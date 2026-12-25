export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  "https://e3ibtzvoyr5uycvv7fwuytkl2u0fcxtt.lambda-url.us-east-1.on.aws";

export const STORAGE_KEY = "bhashaconnect_user";

export type LanguageMode = "Hinglish" | "Hindi" | "English";

export interface Order {
  order_id: string;
  customer_name: string;
  item: string;
  status: string;
  eta: string;
  address: string;
  amount: string;
  ticket_status: string;
}

export interface Telemetry {
  engine: string;
  bedrock_status?: string;
  detected_language: string;
  intent: string;
  matched_order_id: string;
  sentiment: string;
  priority: string;
  ticket_id?: string | null;
  latency_ms: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  orderId?: string;
  dtmfDigit?: string;
  action?: string;
  reason?: string;
  dbMutated?: boolean;
  telemetry?: Telemetry;
  audioBase64?: string | null;
}

export interface SavedProfile {
  name: string;
  city: string;
}

export interface DtmfOption {
  digit: string;
  label: string;
  freqLabel: string;
  pair: [number, number];
  prompt: string;
}

export interface ScenarioTrigger {
  index: string;
  label: string;
  text: string;
}

export interface RiskAssessment {
  score: number;
  label: string;
  stamp: string;
  tone: "safe" | "warn" | "danger" | "closed";
  needsLandmark: boolean;
}

export const QUICK_CITIES = ["Indore", "Gwalior", "Bhopal", "Jaipur"] as const;

export const LANGUAGE_OPTIONS: readonly LanguageMode[] = [
  "Hinglish",
  "Hindi",
  "English",
];

export const DTMF_OPTIONS: readonly DtmfOption[] = [
  {
    digit: "1",
    label: "Track Status",
    freqLabel: "697·1209",
    pair: [697, 1209],
    prompt: "Track my order status and ETA.",
  },
  {
    digit: "2",
    label: "Landmark Fix",
    freqLabel: "697·1336",
    pair: [697, 1336],
    prompt: "Show my current delivery address.",
  },
  {
    digit: "3",
    label: "Cancel Refund",
    freqLabel: "697·1477",
    pair: [697, 1477],
    prompt: "Cancel this order and initiate refund.",
  },
  {
    digit: "9",
    label: "Escalate",
    freqLabel: "852·1477",
    pair: [852, 1477],
    prompt: "Escalate this issue to a priority human specialist.",
  },
];

const CITY_LANDMARKS: Record<string, string> = {
  indore: "77 Palasia Square, Near 56 Dukan, Indore",
  gwalior: "42 City Center, Near DB Mall, Gwalior",
  bhopal: "14 MP Nagar Zone 1, Near Jyoti Talkies, Bhopal",
  jaipur: "28 MI Road, Near Panch Batti, Jaipur",
  bengaluru: "100 Feet Road, Near Indiranagar Metro, Bengaluru",
  delhi: "Connaught Place Block B, Near Rajiv Chowk, New Delhi",
  mumbai: "Hill Road, Near Mehboob Studio, Bandra West, Mumbai",
};

export function getCityLandmark(city: string): string {
  const key = city.trim().toLowerCase();
  if (CITY_LANDMARKS[key]) return CITY_LANDMARKS[key];
  return `Main Market Square, Near Central Chowk, ${city.trim() || "Indore"}`;
}

export function buildScenarios(city: string): ScenarioTrigger[] {
  const landmark = getCityLandmark(city);
  return [
    {
      index: "01",
      label: "Landmark Add Karo",
      text: `Bhai main office mein hoon, delivery address badal ke ${landmark} kar do.`,
    },
    {
      index: "02",
      label: "Fake NDR Dispute",
      text: "Courier wale ne bina call kiye Fake Delivery Attempt mark kar diya hai, aaj hi re-attempt schedule karwao!",
    },
    {
      index: "03",
      label: "Order Status",
      text: "Mera order abhi tak kahan pahuncha hai aur delivery kab tak hogi?",
    },
  ];
}

export function computeRtoRisk(order: Order): RiskAssessment {
  const status = order.status.toLowerCase();
  const ticket = (order.ticket_status || "").toLowerCase();

  if (status === "cancelled") {
    return {
      score: 0,
      label: "CLOSED · REFUNDED",
      stamp: "CANCELLED",
      tone: "closed",
      needsLandmark: false,
    };
  }

  if (ticket.includes("high priority")) {
    return {
      score: 84,
      label: "ESCALATED NDR",
      stamp: "HIGH PRIORITY",
      tone: "danger",
      needsLandmark: true,
    };
  }

  if (status === "delivered") {
    return {
      score: 6,
      label: "VERIFIED DROP",
      stamp: "DELIVERED",
      tone: "safe",
      needsLandmark: false,
    };
  }

  if (ticket.includes("rto saved")) {
    return {
      score: 12,
      label: "RTO PREVENTED",
      stamp: "RTO SAVED",
      tone: "safe",
      needsLandmark: false,
    };
  }

  const addr = order.address.trim();
  const hasSpecificLandmark =
    /near|opp|opposite|behind|beside|square|chowk|mall|plaza|tower|sector|block/i.test(addr);

  if (addr.length < 24 || (!hasSpecificLandmark && addr.length < 30)) {
    return {
      score: 72,
      label: "LANDMARK NEEDED",
      stamp: "AT RISK",
      tone: "danger",
      needsLandmark: true,
    };
  }

  return {
    score: 36,
    label: status === "out for delivery" ? "IN TRANSIT" : "QUEUED DISPATCH",
    stamp: status === "out for delivery" ? "OUT FOR DROP" : "PROCESSING",
    tone: "warn",
    needsLandmark: true,
  };
}

export function extractCityFromAddress(address: string, fallback: string): string {
  const cleaned = address.replace(/\b[A-Z]{2}\b/g, "").trim();
  const parts = cleaned
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !/^\d{6}$/.test(part));
  if (parts.length === 0) return fallback;
  return parts[parts.length - 1];
}

export function formatTimeNow(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatWhatsappDispatch(order: Order | undefined): string {
  if (!order) {
    return "Select an active waybill from the manifest to preview the outbound WhatsApp customer dispatch.";
  }

  if (order.status.toLowerCase() === "cancelled") {
    return `Namaste ${order.customer_name}! Aapka ${order.order_id} (${order.item}) cancel kar diya gaya hai. ${order.amount} ka refund aapke original payment mode mein initiate ho chuka hai.`;
  }

  if (order.ticket_status.toLowerCase().includes("high priority")) {
    return `Namaste ${order.customer_name}! Order ${order.order_id} (${order.item}) priority queue par escalate ho gaya hai. Hamara delivery desk specialist agle 15 min mein call karega.`;
  }

  if (order.ticket_status.toLowerCase().includes("rto saved")) {
    return `Namaste ${order.customer_name}! Landmark confirmed for ${order.order_id} (${order.item}). Updated drop: ${order.address}. Status: ${order.status} · ETA: ${order.eta}.`;
  }

  return `Namaste ${order.customer_name}! Aapka ${order.order_id} (${order.item}) abhi "${order.status}" hai. Drop: ${order.address}. Expected ETA: ${order.eta}.`;
}

export function parseShortEngineName(engine: string): string {
  const lower = engine.toLowerCase();
  if (lower.includes("nova lite")) return "Nova Lite";
  if (lower.includes("fallback")) return "NLU Fallback";
  return engine;
}
