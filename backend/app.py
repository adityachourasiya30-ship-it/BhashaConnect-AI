import os
import re
import json
import base64
from datetime import datetime
from typing import Optional
import boto3
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from mangum import Mangum

AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
TABLE_NAME = os.getenv("DYNAMODB_TABLE", "BhashaConnectOrders")
BEDROCK_MODEL_ID = os.getenv("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0")

app = FastAPI(title="BhashaConnect AWS Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

dynamodb = boto3.resource("dynamodb", region_name=AWS_REGION)
table = dynamodb.Table(TABLE_NAME)
bedrock = boto3.client("bedrock-runtime", region_name=AWS_REGION)
polly = boto3.client("polly", region_name=AWS_REGION)


class ResolveRequest(BaseModel):
    message: str
    order_id: Optional[str] = "ORD-102"
    language: str = "Hinglish"


DEMO_ORDERS = [
    {
        "order_id": "ORD-101",
        "customer_name": "Aarav Sharma",
        "item": "Noise ColorFit Pro 5 Smartwatch",
        "status": "Delivered",
        "eta": "Delivered on 19 Dec",
        "address": "42 City Center, Gwalior, MP",
        "amount": "₹3,499",
        "ticket_status": "None",
    },
    {
        "order_id": "ORD-102",
        "customer_name": "Priya Verma",
        "item": "boAt Nirvana Ion ANC Earbuds",
        "status": "Out for Delivery",
        "eta": "Today by 7:00 PM",
        "address": "18 Vijay Nagar, Indore, MP",
        "amount": "₹2,299",
        "ticket_status": "None",
    },
    {
        "order_id": "ORD-103",
        "customer_name": "Rohan Gupta",
        "item": "Keychron K2 V2 Mechanical Keyboard",
        "status": "Processing",
        "eta": "24 Dec 2026",
        "address": "B-12 Koramangala, Bengaluru, KA",
        "amount": "₹8,499",
        "ticket_status": "None",
    },
]


@app.get("/health")
def health():
    return {"status": "ok", "region": AWS_REGION, "model": BEDROCK_MODEL_ID}


@app.post("/seed")
def seed_orders():
    for order in DEMO_ORDERS:
        table.put_item(Item=order)
    return {"message": "Seeded 3 orders into DynamoDB", "orders": DEMO_ORDERS}


@app.get("/orders")
def get_orders():
    res = table.scan()
    items = sorted(res.get("Items", []), key=lambda x: x["order_id"])
    return {"orders": items}


def synthesize_voice(text: str) -> Optional[str]:
    try:
        res = polly.synthesize_speech(
            Text=text[:500],
            OutputFormat="mp3",
            VoiceId="Kajal",
            Engine="neural",
        )
        audio_bytes = res["AudioStream"].read()
        return base64.b64encode(audio_bytes).decode("utf-8")
    except Exception:
        return None


def local_hinglish_fallback(message: str, order: dict, language: str) -> dict:
    msg_lower = message.lower()
    order_id = order["order_id"]

    if any(k in msg_lower for k in ["address", "pata", "location", "shift", "deliver to"]):
        cleaned_addr = re.sub(
            r"(?i).*?(?:karke|to|address|pata)\s+", "", message
        ).strip()
        cleaned_addr = re.sub(r"(?i)\s*(?:kar do|karo|please|\.)+$", "", cleaned_addr).strip()
        new_addr = cleaned_addr if len(cleaned_addr) > 5 else message
        reply = (
            f"Your delivery address for {order_id} has been updated to {new_addr}."
            if language == "English"
            else f"Ji bilkul! Aapke order {order_id} ka delivery address update karke {new_addr} kar diya gaya hai."
        )
        return {
            "reply": reply,
            "action": "UPDATE_ADDRESS",
            "new_address": new_addr,
            "reason": "Delivery address updated in DynamoDB",
        }

    if any(k in msg_lower for k in ["cancel", "radd", "band karo", "nahi chahiye"]):
        if order.get("status") == "Delivered":
            return {
                "reply": f"Order {order_id} already deliver ho chuka hai, isliye cancel nahi ho sakta. Return ke liye human agent se connect kar raha hoon.",
                "action": "ESCALATE_HUMAN",
                "new_address": None,
                "reason": "Cancel requested on delivered item",
            }
        reply = (
            f"Your order {order_id} has been cancelled and a refund has been initiated."
            if language == "English"
            else f"Aapka order {order_id} cancel kar diya gaya hai aur refund initiate ho gaya hai."
        )
        return {
            "reply": reply,
            "action": "CANCEL_ORDER",
            "new_address": None,
            "reason": "Order cancelled on customer request",
        }

    if any(k in msg_lower for k in ["damage", "toota", "broken", "manager", "human", "agent", "refund", "complaint"]):
        reply = (
            f"I have escalated {order_id} to a priority support specialist who will call you shortly."
            if language == "English"
            else f"Maafi chahte hain! Order {order_id} ke liye priority human specialist ticket raise kar diya hai, wo aapko jaldi call karenge."
        )
        return {
            "reply": reply,
            "action": "ESCALATE_HUMAN",
            "new_address": None,
            "reason": "Priority escalation ticket created",
        }

    reply = (
        f"Order {order_id} ({order.get('item')}) is currently {order.get('status')}. Expected delivery: {order.get('eta')}."
        if language == "English"
        else f"Aapka order {order_id} ({order.get('item')}) abhi '{order.get('status')}' hai. Expected delivery: {order.get('eta')}."
    )
    return {
        "reply": reply,
        "action": "NONE",
        "new_address": None,
        "reason": "Order status fetched from DynamoDB",
    }


@app.post("/resolve")
def resolve_query(req: ResolveRequest):
    order_id = req.order_id.strip().upper() if req.order_id else "ORD-102"
    db_res = table.get_item(Key={"order_id": order_id})
    order = db_res.get("Item")

    if not order:
        raise HTTPException(status_code=404, detail=f"Order {order_id} not found in DynamoDB.")

    system_prompt = """You are BhashaConnect, an autonomous Indian D2C customer resolution agent.
You understand Hindi, English, and Hinglish seamlessly.
Reply in the user's preferred language style (keep replies natural, warm, concise, under 3 sentences, in Roman script so TTS reads smoothly).

Analyze the user's request against the provided Order JSON and decide ONE action:
- "NONE": Informational query (status, ETA, item details).
- "UPDATE_ADDRESS": User wants to change delivery address (extract new_address).
- "CANCEL_ORDER": User explicitly wants to cancel the order (only valid if status is not Delivered).
- "ESCALATE_HUMAN": Damaged product, refund dispute, or angry escalation.

Respond ONLY with valid JSON in this exact format:
{
  "reply": "Your natural response to the customer",
  "action": "NONE | UPDATE_ADDRESS | CANCEL_ORDER | ESCALATE_HUMAN",
  "new_address": "Extracted address if UPDATE_ADDRESS else null",
  "reason": "Short audit log summary"
}"""

    user_prompt = f"""Preferred Language: {req.language}
Current Order Record (DynamoDB): {json.dumps(order)}
Customer Message: "{req.message}" """

    used_bedrock = False
    try:
        bedrock_res = bedrock.converse(
            modelId=BEDROCK_MODEL_ID,
            messages=[{"role": "user", "content": [{"text": user_prompt}]}],
            system=[{"text": system_prompt}],
            inferenceConfig={"maxTokens": 350, "temperature": 0.2},
        )
        raw_output = bedrock_res["output"]["message"]["content"][0]["text"].strip()
        cleaned = raw_output.replace("```json", "").replace("```", "").strip()
        parsed = json.loads(cleaned)
        used_bedrock = True
    except Exception:
        parsed = local_hinglish_fallback(req.message, order, req.language)

    action = parsed.get("action", "NONE")
    reply_text = parsed.get("reply", "Aapki request process kar di gayi hai.")
    new_address = parsed.get("new_address")
    reason = parsed.get("reason", "Query resolved")
    db_mutated = False

    if action == "UPDATE_ADDRESS" and new_address:
        table.update_item(
            Key={"order_id": order_id},
            UpdateExpression="SET address = :addr, ticket_status = :ts",
            ExpressionAttributeValues={
                ":addr": new_address,
                ":ts": f"Address Updated ({datetime.now().strftime('%H:%M')})",
            },
        )
        db_mutated = True

    elif action == "CANCEL_ORDER" and order.get("status") != "Delivered":
        table.update_item(
            Key={"order_id": order_id},
            UpdateExpression="SET #st = :st, eta = :eta, ticket_status = :ts",
            ExpressionAttributeNames={"#st": "status"},
            ExpressionAttributeValues={
                ":st": "Cancelled",
                ":eta": "Cancelled by Customer",
                ":ts": "Refund Initiated",
            },
        )
        db_mutated = True

    elif action == "ESCALATE_HUMAN":
        table.update_item(
            Key={"order_id": order_id},
            UpdateExpression="SET ticket_status = :ts",
            ExpressionAttributeValues={":ts": f"Priority Escalation: {reason[:40]}"},
        )
        db_mutated = True

    updated_order = table.get_item(Key={"order_id": order_id}).get("Item", order)
    audio_b64 = synthesize_voice(reply_text)

    return {
        "reply": reply_text,
        "action": action,
        "reason": reason,
        "db_mutated": db_mutated,
        "updated_order": updated_order,
        "audio_base64": audio_b64,
        "aws_services_used": [
            "Amazon Bedrock" if used_bedrock else "Amazon Bedrock (Pending Quota Fallback)",
            "Amazon DynamoDB",
            "Amazon Polly" if audio_b64 else "Web Speech TTS",
        ],
    }


from mangum import Mangum
handler = Mangum(app)