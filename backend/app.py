import os
import re
import json
import time
import random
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
PRIMARY_NOVA_MODEL = os.getenv("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0")
FALLBACK_NOVA_MODEL = "amazon.nova-lite-v1:0"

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
    dtmf_digit: Optional[str] = None


class CreateOrderRequest(BaseModel):
    order_id: Optional[str] = None
    customer_name: str
    item: str
    status: str = "Processing"
    eta: str = "25 Dec 2026"
    address: str
    amount: str = "₹1,999"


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
    return {
        "status": "ok",
        "region": AWS_REGION,
        "primary_model": PRIMARY_NOVA_MODEL,
        "fallback_model": FALLBACK_NOVA_MODEL,
    }


@app.post("/seed")
def seed_orders():
    for order in DEMO_ORDERS:
        table.put_item(Item=order)
    return {"message": "Reset & seeded 3 demo orders into DynamoDB", "orders": DEMO_ORDERS}


@app.get("/orders")
def get_orders():
    res = table.scan()
    items = sorted(res.get("Items", []), key=lambda x: x["order_id"])
    return {"orders": items}


@app.post("/orders")
def create_order(req: CreateOrderRequest):
    oid = (
        req.order_id.strip().upper()
        if req.order_id and req.order_id.strip()
        else f"ORD-{random.randint(104, 999)}"
    )
    new_item = {
        "order_id": oid,
        "customer_name": req.customer_name.strip(),
        "item": req.item.strip(),
        "status": req.status.strip(),
        "eta": req.eta.strip(),
        "address": req.address.strip(),
        "amount": req.amount.strip(),
        "ticket_status": "None",
    }
    table.put_item(Item=new_item)
    return {"message": f"Order {oid} created in DynamoDB", "order": new_item}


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


def match_order_from_context(message: str, fallback_id: str, all_orders: list) -> dict:
    orders_map = {o["order_id"].upper(): o for o in all_orders}
    msg_upper = message.upper()

    explicit_match = re.search(r"\bORD-\d+\b", msg_upper)
    if explicit_match and explicit_match.group(0) in orders_map:
        return orders_map[explicit_match.group(0)]

    msg_lower = message.lower()
    for o in all_orders:
        item_words = [w for w in o.get("item", "").lower().split() if len(w) > 3]
        name_words = [w for w in o.get("customer_name", "").lower().split() if len(w) > 3]
        if any(w in msg_lower for w in item_words + name_words):
            return o

    return orders_map.get(fallback_id.upper(), all_orders[0])


def detect_sentiment_and_language(message: str, selected_lang: str) -> tuple[str, str]:
    msg_lower = message.lower()
    frustrated_words = [
        "angry", "worst", "late", "delay", "urgent", "jaldi", "bakwas",
        "fraud", "damage", "toota", "broken", "complaint", "refund", "kab tak"
    ]
    sentiment = "Frustrated" if any(w in msg_lower for w in frustrated_words) else "Neutral"

    if any("\u0900" <= ch <= "\u097f" for ch in message):
        detected_lang = "Hindi (Devanagari)"
    elif any(w in msg_lower for w in ["mera", "karo", "kardo", "kar do", "hai", "kahan", "kab", "nahi", "pata", "bhej"]):
        detected_lang = "Hinglish"
    else:
        detected_lang = selected_lang or "English"

    return sentiment, detected_lang


def local_hinglish_fallback(message: str, order: dict, language: str) -> dict:
    msg_lower = message.lower()
    order_id = order["order_id"]
    sentiment, detected_lang = detect_sentiment_and_language(message, language)

    if any(k in msg_lower for k in ["address", "pata", "location", "shift", "deliver to", "indore", "bhopal", "gwalior", "delhi", "mumbai"]):
        cleaned_addr = re.sub(
            r"(?i).*?(?:karke|to|address|pata)\s+", "", message
        ).strip()
        cleaned_addr = re.sub(r"(?i)\s*(?:kar do|kardo|karo|please|\.)+$", "", cleaned_addr).strip()
        new_addr = cleaned_addr if len(cleaned_addr) > 5 else message
        reply = (
            f"Your delivery address for {order_id} ({order.get('item')}) has been updated to {new_addr}."
            if language == "English"
            else f"Ji bilkul! Aapke {order.get('item')} ({order_id}) ka delivery address update karke {new_addr} kar diya gaya hai."
        )
        return {
            "reply": reply,
            "action": "UPDATE_ADDRESS",
            "target_order_id": order_id,
            "new_address": new_addr,
            "sentiment": sentiment,
            "detected_language": detected_lang,
            "reason": "Delivery address updated in DynamoDB",
        }

    if any(k in msg_lower for k in ["cancel", "radd", "band karo", "nahi chahiye"]):
        if order.get("status") == "Delivered":
            return {
                "reply": f"Order {order_id} already deliver ho chuka hai, isliye cancel nahi ho sakta. Return ke liye priority human specialist se connect kar raha hoon.",
                "action": "ESCALATE_HUMAN",
                "target_order_id": order_id,
                "new_address": None,
                "sentiment": "Frustrated",
                "detected_language": detected_lang,
                "reason": "Cancel requested on already delivered item",
            }
        reply = (
            f"Your order {order_id} has been cancelled and a refund of {order.get('amount')} has been initiated."
            if language == "English"
            else f"Aapka order {order_id} cancel kar diya gaya hai aur {order.get('amount')} ka refund initiate ho gaya hai."
        )
        return {
            "reply": reply,
            "action": "CANCEL_ORDER",
            "target_order_id": order_id,
            "new_address": None,
            "sentiment": sentiment,
            "detected_language": detected_lang,
            "reason": "Order cancelled on customer request",
        }

    if any(k in msg_lower for k in ["damage", "toota", "broken", "manager", "human", "agent", "refund", "complaint", "escalate"]):
        reply = (
            f"I have escalated {order_id} to a priority support specialist who will call you shortly."
            if language == "English"
            else f"Maafi chahte hain! Order {order_id} ke liye priority human specialist ticket raise kar diya hai, wo aapko jaldi call karenge."
        )
        return {
            "reply": reply,
            "action": "ESCALATE_HUMAN",
            "target_order_id": order_id,
            "new_address": None,
            "sentiment": "Frustrated",
            "detected_language": detected_lang,
            "reason": "Priority escalation ticket created",
        }

    reply = (
        f"Order {order_id} ({order.get('item')}) is currently {order.get('status')}. Expected delivery: {order.get('eta')} at {order.get('address')}."
        if language == "English"
        else f"Aapka order {order_id} ({order.get('item')}) abhi '{order.get('status')}' hai. Delivery {order.get('eta')} tak {order.get('address')} par hogi."
    )
    return {
        "reply": reply,
        "action": "NONE",
        "target_order_id": order_id,
        "new_address": None,
        "sentiment": sentiment,
        "detected_language": detected_lang,
        "reason": "Order status fetched from DynamoDB",
    }


def invoke_amazon_nova(system_prompt: str, user_prompt: str) -> tuple[dict, str]:
    last_error = None
    for model_id in [PRIMARY_NOVA_MODEL, FALLBACK_NOVA_MODEL]:
        try:
            bedrock_res = bedrock.converse(
                modelId=model_id,
                messages=[{"role": "user", "content": [{"text": user_prompt}]}],
                system=[{"text": system_prompt}],
                inferenceConfig={"maxTokens": 400, "temperature": 0.2},
            )
            raw_output = bedrock_res["output"]["message"]["content"][0]["text"].strip()
            cleaned = raw_output.replace("```json", "").replace("```", "").strip()
            return json.loads(cleaned), model_id
        except Exception as err:
            last_error = err
            continue
    raise last_error


@app.post("/resolve")
def resolve_query(req: ResolveRequest):
    start_time = time.perf_counter()

    scan_res = table.scan()
    all_orders = sorted(scan_res.get("Items", []), key=lambda x: x["order_id"])
    if not all_orders:
        raise HTTPException(status_code=404, detail="No orders found in DynamoDB. Click Seed Orders first.")

    fallback_id = req.order_id.strip().upper() if req.order_id else "ORD-102"
    matched_order = match_order_from_context(req.message, fallback_id, all_orders)
    order_id = matched_order["order_id"]

    effective_message = req.message
    if req.dtmf_digit:
        dtmf_map = {
            "1": f"[{order_id}] Track my order status and ETA.",
            "2": f"[{order_id}] Show my current delivery address.",
            "3": f"[{order_id}] Cancel this order and initiate refund.",
            "9": f"[{order_id}] Escalate this issue to a priority human specialist.",
        }
        effective_message = dtmf_map.get(req.dtmf_digit, req.message)

    system_prompt = """You are BhashaConnect, an autonomous Indian D2C customer support AI agent.
You understand Hindi, English, and code-mixed Hinglish seamlessly.
Reply in the user's preferred language style (keep replies natural, warm, concise, under 3 sentences, in Roman script so TTS reads smoothly).

You are given ALL live customer orders from DynamoDB. First identify which order_id the customer is referring to (by order ID, product name, or customer name; default to the selected order_id if unspecified).
Then decide ONE action:
- "NONE": Informational query (order tracking, status, ETA, address check).
- "UPDATE_ADDRESS": User wants to change delivery address (extract clean new_address).
- "CANCEL_ORDER": User explicitly wants to cancel the order (only valid if status is not Delivered; if Delivered, use ESCALATE_HUMAN).
- "ESCALATE_HUMAN": Damaged product, refund dispute, urgent complaint, or frustrated customer.

Respond ONLY with valid JSON in this exact format:
{
  "reply": "Your natural response to the customer",
  "action": "NONE | UPDATE_ADDRESS | CANCEL_ORDER | ESCALATE_HUMAN",
  "target_order_id": "ORD-XXX",
  "new_address": "Extracted address if UPDATE_ADDRESS else null",
  "sentiment": "Neutral | Urgent | Frustrated",
  "detected_language": "Hinglish | Hindi | English",
  "reason": "Short audit log summary"
}"""

    user_prompt = f"""Preferred Language: {req.language}
Default Selected Order ID: {order_id}
All Live Orders in DynamoDB: {json.dumps(all_orders, default=str)}
Customer Message: "{effective_message}" """

    used_bedrock = False
    active_model_name = "Local Rule Fallback"
    try:
        parsed, model_used = invoke_amazon_nova(system_prompt, user_prompt)
        used_bedrock = True
        active_model_name = f"Amazon Nova Lite ({model_used})"
    except Exception:
        parsed = local_hinglish_fallback(effective_message, matched_order, req.language)

    target_id = (parsed.get("target_order_id") or order_id).strip().upper()
    orders_lookup = {o["order_id"].upper(): o for o in all_orders}
    order = orders_lookup.get(target_id, matched_order)
    order_id = order["order_id"]

    action = parsed.get("action", "NONE")
    reply_text = parsed.get("reply", "Aapki request process kar di gayi hai.")
    new_address = parsed.get("new_address")
    reason = parsed.get("reason", "Query resolved")
    sentiment = parsed.get("sentiment", "Neutral")
    detected_language = parsed.get("detected_language", req.language)
    db_mutated = False
    ticket_id = None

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

    elif action == "ESCALATE_HUMAN" or sentiment == "Frustrated":
        ticket_id = f"TKT-{random.randint(1000, 9999)}"
        table.update_item(
            Key={"order_id": order_id},
            UpdateExpression="SET ticket_status = :ts",
            ExpressionAttributeValues={
                ":ts": f"HIGH PRIORITY [{ticket_id}]: {reason[:35]}"
            },
        )
        db_mutated = True

    updated_order = table.get_item(Key={"order_id": order_id}).get("Item", order)
    audio_b64 = synthesize_voice(reply_text)
    latency_ms = int((time.perf_counter() - start_time) * 1000)

    return {
        "reply": reply_text,
        "action": action,
        "reason": reason,
        "db_mutated": db_mutated,
        "updated_order": updated_order,
        "audio_base64": audio_b64,
        "telemetry": {
            "engine": active_model_name,
            "detected_language": detected_language,
            "intent": action,
            "matched_order_id": order_id,
            "sentiment": sentiment,
            "priority": "HIGH" if (action == "ESCALATE_HUMAN" or sentiment == "Frustrated") else "NORMAL",
            "ticket_id": ticket_id,
            "latency_ms": latency_ms,
        },
        "aws_services_used": [
            "Amazon Nova Lite (Bedrock)" if used_bedrock else "Amazon Bedrock (Fallback Active)",
            "Amazon DynamoDB",
            "Amazon Polly (Kajal Neural)" if audio_b64 else "Web Speech TTS",
        ],
    }


handler = Mangum(app)