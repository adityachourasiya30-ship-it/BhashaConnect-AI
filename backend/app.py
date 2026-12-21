import os
import re
import json
import time
import random
import base64
from datetime import datetime
from typing import Optional, List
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


class ChatTurn(BaseModel):
    role: str
    text: str


class ResolveRequest(BaseModel):
    message: str
    order_id: Optional[str] = "ORD-102"
    language: str = "Hinglish"
    dtmf_digit: Optional[str] = None
    history: Optional[List[ChatTurn]] = []


class CreateOrderRequest(BaseModel):
    order_id: Optional[str] = None
    customer_name: str
    item: str
    status: str = "Out for Delivery"
    eta: str = "Tomorrow by 6:00 PM"
    address: str
    amount: str = "₹2,499"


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
    existing = table.scan().get("Items", [])
    for item in existing:
        table.delete_item(Key={"order_id": item["order_id"]})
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
    existing = table.scan().get("Items", [])
    max_num = 103
    for o in existing:
        m = re.search(r"ORD-(\d+)", str(o.get("order_id", "")).upper())
        if m:
            max_num = max(max_num, int(m.group(1)))

    oid = (
        req.order_id.strip().upper()
        if req.order_id and req.order_id.strip()
        else f"ORD-{max_num + 1}"
    )
    new_item = {
        "order_id": oid,
        "customer_name": req.customer_name.strip(),
        "item": req.item.strip(),
        "status": req.status.strip() or "Out for Delivery",
        "eta": req.eta.strip() or "Tomorrow by 6:00 PM",
        "address": req.address.strip(),
        "amount": req.amount.strip() or "₹2,499",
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
    msg_lower = message.lower()

    # 1. Match ORD-104, ORD 104, ORD104, or standalone 3-digit order number
    explicit_match = re.search(r"\bORD[\s-]?(\d+)\b", msg_upper)
    if explicit_match:
        candidate = f"ORD-{explicit_match.group(1)}"
        if candidate in orders_map:
            return orders_map[candidate]

    num_match = re.search(r"\b(1\d{2})\b", msg_upper)
    if num_match:
        candidate = f"ORD-{num_match.group(1)}"
        if candidate in orders_map:
            return orders_map[candidate]

    # 2. Match "naya / new / latest / recent" order
    if any(k in msg_lower for k in ["naya", "new", "latest", "recent", "abhi add", "abhi banaya"]):
        return all_orders[-1]

    # 3. Match by product name or customer name (any word >= 2 chars)
    stop_words = {"order", "mera", "meri", "mere", "status", "address", "cancel", "change", "karo", "kardo", "hai", "the", "for", "and"}
    for o in reversed(all_orders):
        item_words = [w for w in re.findall(r"[a-z0-9]+", o.get("item", "").lower()) if len(w) >= 2 and w not in stop_words]
        name_words = [w for w in re.findall(r"[a-z0-9]+", o.get("customer_name", "").lower()) if len(w) >= 2 and w not in stop_words]
        if any(re.search(rf"\b{re.escape(w)}\b", msg_lower) for w in item_words + name_words):
            return o

    return orders_map.get(fallback_id.upper(), all_orders[-1])


def detect_sentiment_and_language(message: str, selected_lang: str) -> tuple[str, str]:
    msg_lower = message.lower()
    frustrated_words = [
        "angry", "worst", "late", "delay", "urgent", "jaldi", "bakwas", "kharab",
        "fraud", "damage", "toota", "broken", "complaint", "refund", "kab tak", "wtf"
    ]
    sentiment = "Frustrated" if any(w in msg_lower for w in frustrated_words) else "Neutral"

    if any("\u0900" <= ch <= "\u097f" for ch in message):
        detected_lang = "Hindi (Devanagari)"
    elif any(w in msg_lower for w in ["mera", "karo", "kardo", "kar do", "hai", "kahan", "kab", "nahi", "pata", "bhej", "kya", "mujhe", "bhai"]):
        detected_lang = "Hinglish"
    else:
        detected_lang = selected_lang or "English"

    return sentiment, detected_lang


def extract_clean_address(message: str) -> str:
    patterns = [
        r"(?i)(?:address|pata|location)\s+(?:change\s+)?(?:karke|kar\s*ke|to|is|:)?\s*(.+)",
        r"(?i)(?:deliver\s+to|shift\s+to|bhej\s+do|send\s+to)\s+(.+)",
        r"(?i)(?:karke|kar\s*ke)\s+(.+)",
    ]
    extracted = message
    for pat in patterns:
        m = re.search(pat, message)
        if m and len(m.group(1).strip()) >= 4:
            extracted = m.group(1).strip()
            break
    extracted = re.sub(r"(?i)\s*(?:kar\s*do|kardo|karo|bhej\s*do|please|pls|\.)+$", "", extracted).strip()
    return extracted if len(extracted) >= 4 else message.strip()


def local_hinglish_fallback(message: str, order: dict, language: str) -> dict:
    msg_lower = message.lower().strip()
    order_id = order["order_id"]
    sentiment, detected_lang = detect_sentiment_and_language(message, language)

    # 1. Greetings / Capability queries
    if re.fullmatch(r"(hi|hello|hey|namaste|hii+|helo|start|help|kya kar sakte ho.*)", msg_lower):
        reply = (
            f"Namaste {order.get('customer_name')}! I am currently viewing your {order.get('item')} ({order_id}, Status: {order.get('status')}). You can ask me to track it, change the delivery address, cancel, or escalate an issue."
            if language == "English"
            else f"Namaste {order.get('customer_name')}! Abhi aapka active order {order_id} ({order.get('item')}) hai jo '{order.get('status')}' hai. Aap iska status pooch sakte hain, address badal sakte hain, ya cancel/complaint kar sakte hain."
        )
        return {
            "reply": reply,
            "action": "NONE",
            "target_order_id": order_id,
            "new_address": None,
            "sentiment": "Neutral",
            "detected_language": detected_lang,
            "reason": "Greeting & active order context shared",
        }

    # 2. Address update (prevents RTO)
    if any(k in msg_lower for k in ["address", "pata", "location", "shift", "deliver to", "bhej do", "badal", "change"]) and not any(k in msg_lower for k in ["cancel", "refund", "damage"]):
        new_addr = extract_clean_address(message)
        reply = (
            f"Done! Delivery address for {order.get('item')} ({order_id}) is updated to {new_addr} to prevent delivery failure."
            if language == "English"
            else f"Ji bilkul! Aapke {order.get('item')} ({order_id}) ka delivery address update karke '{new_addr}' kar diya gaya hai taaki delivery miss na ho."
        )
        return {
            "reply": reply,
            "action": "UPDATE_ADDRESS",
            "target_order_id": order_id,
            "new_address": new_addr,
            "sentiment": sentiment,
            "detected_language": detected_lang,
            "reason": "Delivery address updated (RTO prevented)",
        }

    # 3. Cancel order
    if any(k in msg_lower for k in ["cancel", "radd", "band karo", "nahi chahiye", "wapas"]):
        if order.get("status") == "Delivered":
            return {
                "reply": f"Order {order_id} ({order.get('item')}) already deliver ho chuka hai, isliye direct cancel nahi ho sakta. Maine return pickup ke liye priority specialist ticket raise kar diya hai.",
                "action": "ESCALATE_HUMAN",
                "target_order_id": order_id,
                "new_address": None,
                "sentiment": "Frustrated",
                "detected_language": detected_lang,
                "reason": "Return requested on delivered order",
            }
        reply = (
            f"Order {order_id} ({order.get('item')}) has been cancelled and a refund of {order.get('amount')} is initiated."
            if language == "English"
            else f"Aapka order {order_id} ({order.get('item')}) cancel kar diya gaya hai aur {order.get('amount')} ka refund initiate ho gaya hai."
        )
        return {
            "reply": reply,
            "action": "CANCEL_ORDER",
            "target_order_id": order_id,
            "new_address": None,
            "sentiment": sentiment,
            "detected_language": detected_lang,
            "reason": "Order cancelled & refund initiated",
        }

    # 4. Escalate / Damaged / Refund dispute
    if any(k in msg_lower for k in ["damage", "toota", "broken", "kharab", "manager", "human", "agent", "refund", "complaint", "escalate", "late"]):
        reply = (
            f"I have escalated {order_id} ({order.get('item')}) to a priority human specialist who will call you within 15 minutes."
            if language == "English"
            else f"Maafi chahte hain! Order {order_id} ({order.get('item')}) ke liye high-priority human specialist ticket raise kar diya hai, wo aapko 15 minute mein call karenge."
        )
        return {
            "reply": reply,
            "action": "ESCALATE_HUMAN",
            "target_order_id": order_id,
            "new_address": None,
            "sentiment": "Frustrated",
            "detected_language": detected_lang,
            "reason": "Priority human escalation ticket raised",
        }

    # 5. Default contextual status & details reply
    reply = (
        f"{order.get('customer_name')}, your order {order_id} ({order.get('item')}, {order.get('amount')}) is currently '{order.get('status')}'. Expected delivery: {order.get('eta')} at {order.get('address')}."
        if language == "English"
        else f"{order.get('customer_name')} ji, aapka order {order_id} ({order.get('item')}, {order.get('amount')}) abhi '{order.get('status')}' hai. Delivery {order.get('eta')} tak '{order.get('address')}' par scheduled hai."
    )
    return {
        "reply": reply,
        "action": "NONE",
        "target_order_id": order_id,
        "new_address": None,
        "sentiment": sentiment,
        "detected_language": detected_lang,
        "reason": "Live order details fetched from DynamoDB",
    }


def invoke_amazon_nova(system_prompt: str, user_prompt: str) -> tuple[dict, str]:
    last_error = None
    for model_id in [PRIMARY_NOVA_MODEL, FALLBACK_NOVA_MODEL]:
        try:
            bedrock_res = bedrock.converse(
                modelId=model_id,
                messages=[{"role": "user", "content": [{"text": user_prompt}]}],
                system=[{"text": system_prompt}],
                inferenceConfig={"maxTokens": 450, "temperature": 0.2},
            )
            raw_output = bedrock_res["output"]["message"]["content"][0]["text"].strip()
            json_match = re.search(r"\{.*\}", raw_output, re.DOTALL)
            if not json_match:
                raise ValueError("No JSON object returned by Nova")
            return json.loads(json_match.group(0)), model_id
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
        raise HTTPException(status_code=404, detail="No orders found in DynamoDB. Click Reset Demo first.")

    fallback_id = req.order_id.strip().upper() if req.order_id else all_orders[-1]["order_id"]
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

    history_text = ""
    if req.history:
        recent = req.history[-4:]
        history_text = "\nRecent Conversation:\n" + "\n".join(
            f"- {turn.role.upper()}: {turn.text}" for turn in recent
        )

    system_prompt = """You are BhashaConnect AI, an autonomous Indian D2C voice customer support agent built to prevent Return-to-Origin (RTO) failures and resolve Tier-2/3 Hinglish, Hindi, and English customer queries autonomously.

Rules:
1. Understand natural Hinglish, Hindi, and English—even messy or informal phrasing.
2. Identify the exact target_order_id from the DynamoDB list using order ID, product name, customer name, "naya/new order", or the active selected order_id.
3. Reply warmly and directly in the user's language (Roman script so Indian TTS reads smoothly, max 2-3 sentences). Address the customer by name when helpful.
4. Choose ONE action:
   - "NONE": Greetings, general questions, order tracking, ETA, price, or address verification.
   - "UPDATE_ADDRESS": Customer wants to change/shift delivery address (extract clean new_address).
   - "CANCEL_ORDER": Customer wants to cancel (only if status != "Delivered"; if Delivered, use "ESCALATE_HUMAN").
   - "ESCALATE_HUMAN": Damaged/broken item, refund dispute, late delivery complaint, or angry/frustrated customer.

Respond ONLY with valid JSON:
{
  "reply": "Natural response to customer",
  "action": "NONE | UPDATE_ADDRESS | CANCEL_ORDER | ESCALATE_HUMAN",
  "target_order_id": "ORD-XXX",
  "new_address": "Clean address string if UPDATE_ADDRESS else null",
  "sentiment": "Neutral | Urgent | Frustrated",
  "detected_language": "Hinglish | Hindi | English",
  "reason": "Short audit log summary"
}"""

    user_prompt = f"""Preferred Language: {req.language}
Active Context Order ID: {order_id}
All Live Orders in DynamoDB: {json.dumps(all_orders, default=str)}{history_text}
Latest Customer Message: "{effective_message}" """

    used_bedrock = False
    bedrock_err_msg = None
    active_model_name = "Smart NLU Fallback"
    try:
        parsed, model_used = invoke_amazon_nova(system_prompt, user_prompt)
        used_bedrock = True
        active_model_name = f"Amazon Nova Lite ({model_used})"
    except Exception as err:
        bedrock_err_msg = type(err).__name__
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
                ":ts": f"RTO Saved • Address Updated ({datetime.now().strftime('%H:%M')})",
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
            "bedrock_status": "Connected" if used_bedrock else f"Fallback ({bedrock_err_msg})",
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