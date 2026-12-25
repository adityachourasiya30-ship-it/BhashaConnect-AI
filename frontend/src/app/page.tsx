"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Mic,
  MicOff,
  Send,
  Database,
  Volume2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Plus,
  X,
  Hash,
  ShieldAlert,
  Zap,
  PhoneCall,
  Truck,
  Bot,
  IndianRupee,
  MapPin,
  MessageSquare,
  Activity,
  Check,
  Copy,
  ArrowRight,
} from "lucide-react";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  "https://e3ibtzvoyr5uycvv7fwuytkl2u0fcxtt.lambda-url.us-east-1.on.aws";

interface Order {
  order_id: string;
  customer_name: string;
  item: string;
  status: string;
  eta: string;
  address: string;
  amount: string;
  ticket_status: string;
}

interface Telemetry {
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

interface Message {
  role: "user" | "assistant";
  text: string;
  action?: string;
  reason?: string;
  dbMutated?: boolean;
  telemetry?: Telemetry;
  audioBase64?: string | null;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SAMPLE_PROMPTS = [
  {
    badge: "RTO Fix",
    label: "📍 Landmark Add Karo",
    text: "Bhai main office mein hoon, delivery address badal ke 77 Palasia Square, Near 56 Dukan Indore kar do.",
  },
  {
    badge: "NDR Buster",
    label: "🚚 Fake Delivery NDR Dispute",
    text: "Courier wale ne bina call kiye Fake Delivery Attempt mark kar diya hai, aaj hi re-attempt schedule karwao!",
  },
  {
    badge: "Prepaid Switch",
    label: "💳 COD ko UPI Prepaid Badlo",
    text: "Mera order abhi tak kahan pahuncha hai aur kya main COD ko UPI prepaid mein convert kar sakta hoon?",
  },
  {
    badge: "Escalation",
    label: "⚠️ Damaged Box / Refund",
    text: "Parcel ka box damaged aaya hai, mujhe turant replacement ya refund ticket raise karna hai!",
  },
];

const DTMF_OPTIONS = [
  { digit: "1", title: "Track Status", desc: "Live status & ETA" },
  { digit: "2", title: "Landmark Fix", desc: "Verify drop location" },
  { digit: "3", title: "Cancel & Refund", desc: "Instant cancellation" },
  { digit: "9", title: "Priority Agent", desc: "Raise human ticket" },
];

const PIPELINE_STEPS = [
  { id: 1, title: "Hinglish NLP", sub: "Intent & Lang" },
  { id: 2, title: "Nova Lite", sub: "Bedrock Tooling" },
  { id: 3, title: "DynamoDB", sub: "Atomic Sync" },
  { id: 4, title: "Polly Neural", sub: "Kajal Voice" },
];

function computeOrderRtoRisk(ord: Order): {
  score: number;
  label: string;
  tone: "safe" | "warn" | "danger" | "closed";
} {
  if (ord.status === "Cancelled") {
    return { score: 0, label: "Order Closed", tone: "closed" };
  }
  if (ord.status === "Delivered" || ord.ticket_status.includes("RTO Saved")) {
    return { score: 12, label: "Low RTO Risk", tone: "safe" };
  }
  if (ord.ticket_status.includes("HIGH PRIORITY")) {
    return { score: 82, label: "Escalated NDR", tone: "danger" };
  }
  const hasDetailedAddress = ord.address.trim().length >= 24;
  return hasDetailedAddress
    ? { score: 34, label: "Moderate Risk", tone: "warn" }
    : { score: 74, label: "Missing Landmark", tone: "danger" };
}

export default function BhashaConnectConsole() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("ORD-102");
  const [language, setLanguage] = useState<string>("Hinglish");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [pipelineStep, setPipelineStep] = useState<number>(4);
  const [listening, setListening] = useState<boolean>(false);
  const [showKeypad, setShowKeypad] = useState<boolean>(false);
  const [showNewOrderModal, setShowNewOrderModal] = useState<boolean>(false);
  const [resolvedCount, setResolvedCount] = useState<number>(0);
  const [copiedWa, setCopiedWa] = useState<boolean>(false);

  const [newOrderForm, setNewOrderForm] = useState({
    customer_name: "",
    item: "",
    address: "",
    amount: "₹2,499",
    status: "Out for Delivery",
    eta: "Tomorrow by 6:00 PM",
  });

  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      text: "Namaste! Main BhashaConnect AI hoon—Indian D2C orders ke liye autonomous Hinglish voice support. Apne active order ka status poochein, delivery landmark update karein (RTO bachane ke liye), ya naya order add karke test karein.",
    },
  ]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/orders`);
      const data = await res.json();
      if (data.orders?.length) {
        setOrders(data.orders);
      }
    } catch (err) {
      console.error("Failed to fetch orders:", err);
    }
  }, []);

  const handleSeed = async () => {
    setLoading(true);
    try {
      await fetch(`${API_BASE}/seed`, { method: "POST" });
      await fetchOrders();
      setSelectedOrderId("ORD-102");
      setResolvedCount(0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // Animate 4-stage AWS execution pipeline during live Bedrock resolution
  useEffect(() => {
    if (!loading) {
      setPipelineStep(4);
      return;
    }
    setPipelineStep(1);
    const interval = setInterval(() => {
      setPipelineStep((prev) => (prev < 3 ? prev + 1 : 3));
    }, 450);
    return () => clearInterval(interval);
  }, [loading]);

  const playDtmfTone = (digit: string) => {
    if (typeof window === "undefined") return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const freqs: Record<string, [number, number]> = {
        "1": [697, 1209],
        "2": [697, 1336],
        "3": [697, 1477],
        "9": [852, 1477],
      };
      const [f1, f2] = freqs[digit] || [770, 1336];
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.frequency.value = f1;
      osc2.frequency.value = f2;
      gain.gain.value = 0.08;
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc1.start();
      osc2.start();
      setTimeout(() => {
        osc1.stop();
        osc2.stop();
        ctx.close().catch(() => {});
      }, 160);
    } catch {
      // Ignore if blocked
    }
  };

  const playAudio = (base64Audio: string | null | undefined, fallbackText: string) => {
    if (base64Audio) {
      const audio = new Audio(`data:audio/mp3;base64,${base64Audio}`);
      audio.play().catch(() => {});
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(fallbackText);
      utterance.lang = "hi-IN";
      window.speechSynthesis.speak(utterance);
    }
  };

  const sendMessage = async (
    customText?: string,
    customOrderId?: string,
    dtmfDigit?: string
  ) => {
    const query = (customText ?? input).trim();
    const targetOrder = customOrderId ?? selectedOrderId;
    if (!query || loading) return;

    if (dtmfDigit) {
      playDtmfTone(dtmfDigit);
    }

    const userDisplay = dtmfDigit ? `[DTMF #${dtmfDigit}] ${query}` : query;
    const historyPayload = messages.slice(-4).map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: "user", text: userDisplay }]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: query,
          order_id: targetOrder,
          language,
          dtmf_digit: dtmfDigit ?? null,
          history: historyPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Resolution failed");

      const matchedId = data.telemetry?.matched_order_id;
      if (matchedId) {
        setSelectedOrderId(matchedId);
      }
      setResolvedCount((c) => c + 1);

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: data.reply,
          action: data.action,
          reason: data.reason,
          dbMutated: data.db_mutated,
          telemetry: data.telemetry,
          audioBase64: data.audio_base64,
        },
      ]);

      playAudio(data.audio_base64, data.reply);
      await fetchOrders();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Resolution failed";
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: `Error: ${message}. Right panel par "Reset Demo" click karke DynamoDB orders initialize karein.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrderForm.customer_name.trim() || !newOrderForm.item.trim() || !newOrderForm.address.trim()) {
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newOrderForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to create order");

      if (data.order?.order_id) {
        await fetchOrders();
        setSelectedOrderId(data.order.order_id);
        setShowNewOrderModal(false);
        setNewOrderForm({
          customer_name: "",
          item: "",
          address: "",
          amount: "₹2,499",
          status: "Out for Delivery",
          eta: "Tomorrow by 6:00 PM",
        });
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            text: `Active Caller switched to ${data.order.customer_name} (${data.order.order_id} • ${data.order.item}). Ab aap is order ka address update ya tracking test kar sakte hain!`,
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save order";
      alert(`Order save failed: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRecognition = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Speech recognition requires Chrome or Edge.");
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = language === "English" ? "en-IN" : "hi-IN";
    recognition.interimResults = false;
    recognition.onstart = () => setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setInput(transcript);
      sendMessage(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
  };

  const activeOrder = orders.find((o) => o.order_id === selectedOrderId) || orders[0];
  const rtoSavedCount = orders.filter((o) => o.ticket_status.includes("RTO Saved")).length;
  const escalatedCount = orders.filter((o) => o.ticket_status.includes("HIGH PRIORITY")).length;
  const estimatedSavingsInr = rtoSavedCount * 140 + resolvedCount * 35;

  const latestTelemetry = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && m.telemetry)?.telemetry;

  const whatsappPreviewText = activeOrder
    ? `Namaste ${activeOrder.customer_name}! Aapka order ${activeOrder.order_id} (${activeOrder.item}) ab "${activeOrder.status}" hai. Drop Location: ${activeOrder.address}. ETA: ${activeOrder.eta}. — BhashaConnect AI`
    : "Namaste! Select an order to preview automated customer WhatsApp confirmation.";

  const copyWhatsAppPreview = () => {
    if (typeof navigator !== "undefined") {
      navigator.clipboard.writeText(whatsappPreviewText).catch(() => {});
      setCopiedWa(true);
      setTimeout(() => setCopiedWa(false), 1800);
    }
  };

  return (
    <div className="min-h-screen bg-[#120C08] text-[#F5EBE0] p-4 md:p-8 font-sans selection:bg-[#C86D3B]/30 selection:text-[#F5EBE0]">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Top Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#3D2B20] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-[#C86D3B]/15 text-[#E89B6E] border border-[#C86D3B]/40">
                D2C COD RTO & Hinglish Voice Engine
              </span>
              <span className="text-xs text-[#A8927E]">
                Amazon Nova Lite • DynamoDB • Polly Neural • AWS Lambda
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1.5 text-[#F5EBE0]">
              BhashaConnect <span className="text-[#D97B43]">AI</span>
            </h1>
            <p className="text-sm text-[#C7B4A3] mt-0.5">
              Autonomous Tier-2/3 voice support that prevents COD Return-to-Origin (RTO) losses & resolves NDR disputes in real time.
            </p>
          </div>

          <div className="flex items-center gap-2 bg-[#1C130E] p-1.5 rounded-xl border border-[#3D2B20]">
            {["Hinglish", "Hindi", "English"].map((lang) => (
              <button
                key={lang}
                onClick={() => setLanguage(lang)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition ${
                  language === lang
                    ? "bg-[#C86D3B] text-[#FFF9F2] shadow-sm"
                    : "text-[#C7B4A3] hover:text-[#F5EBE0] hover:bg-[#261A13]"
                }`}
              >
                {lang}
              </button>
            ))}
          </div>
        </header>

        {/* Live Business & RTO Impact Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#1C130E] border border-[#3D2B20] rounded-xl px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#9E8875]">Autonomous Calls</p>
              <p className="text-xl font-bold text-[#F5EBE0] mt-0.5">{resolvedCount} Resolved</p>
              <p className="text-[10px] text-[#9E8875] mt-0.5">Zero human agent wait time</p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#261A13] border border-[#3D2B20]">
              <Bot className="w-5 h-5 text-[#D97B43]" />
            </div>
          </div>

          <div className="bg-[#1C130E] border border-[#3D2B20] rounded-xl px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#9E8875]">RTO Deliveries Saved</p>
              <p className="text-xl font-bold text-[#63C18D] mt-0.5">{rtoSavedCount} Orders</p>
              <p className="text-[10px] text-[#9E8875] mt-0.5">Address & landmark verified</p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#1A2B22] border border-[#2D4F3E]">
              <Truck className="w-5 h-5 text-[#63C18D]" />
            </div>
          </div>

          <div className="bg-[#1C130E] border border-[#3D2B20] rounded-xl px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#9E8875]">Logistics Savings</p>
              <p className="text-xl font-bold text-[#E5A472] mt-0.5">
                ₹{estimatedSavingsInr.toLocaleString("en-IN")}
              </p>
              <p className="text-[10px] text-[#9E8875] mt-0.5">₹140/RTO + ₹35/call saved</p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#2B1D14] border border-[#4D3425]">
              <IndianRupee className="w-5 h-5 text-[#E5A472]" />
            </div>
          </div>

          <div className="bg-[#1C130E] border border-[#3D2B20] rounded-xl px-4 py-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#9E8875]">Priority NDR Tickets</p>
              <p className="text-xl font-bold text-[#E46F55] mt-0.5">{escalatedCount} Escalated</p>
              <p className="text-[10px] text-[#9E8875] mt-0.5">Instant human handoff queue</p>
            </div>
            <div className="p-2.5 rounded-lg bg-[#2D1712] border border-[#522920]">
              <ShieldAlert className="w-5 h-5 text-[#E46F55]" />
            </div>
          </div>
        </div>

        {/* Main Two-Column Console */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Panel: Voice/Chat Agent + Live AWS Pipeline */}
          <section className="lg:col-span-7 bg-[#1C130E] border border-[#3D2B20] rounded-2xl p-5 flex flex-col justify-between min-h-[600px]">
            <div className="space-y-3.5">
              {/* Active Caller Context Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#140D09] border border-[#3D2B20] rounded-xl px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs">
                  <PhoneCall className="w-3.5 h-3.5 text-[#63C18D] shrink-0" />
                  <span className="text-[#9E8875]">Active Caller:</span>
                  {activeOrder ? (
                    <span className="font-semibold text-[#F5EBE0]">
                      {activeOrder.customer_name}{" "}
                      <span className="text-[#E5A472] font-mono">({activeOrder.order_id})</span>
                    </span>
                  ) : (
                    <span className="text-[#C7B4A3]">{selectedOrderId}</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowKeypad((prev) => !prev)}
                    className={`flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border transition ${
                      showKeypad
                        ? "bg-[#C86D3B]/20 border-[#C86D3B] text-[#F0A87D]"
                        : "bg-[#261A13] border-[#3D2B20] text-[#C7B4A3] hover:border-[#573D2E]"
                    }`}
                  >
                    <Hash className="w-3.5 h-3.5" />
                    <span>IVR Keypad</span>
                  </button>

                  <select
                    value={selectedOrderId}
                    onChange={(e) => setSelectedOrderId(e.target.value)}
                    className="bg-[#261A13] border border-[#3D2B20] text-xs rounded-lg px-2.5 py-1 text-[#F5EBE0] focus:outline-none focus:border-[#C86D3B]"
                  >
                    {orders.length > 0 ? (
                      orders.map((o) => (
                        <option key={o.order_id} value={o.order_id}>
                          {o.order_id} • {o.customer_name} ({o.item.split(" ")[0]})
                        </option>
                      ))
                    ) : (
                      <option value="ORD-102">ORD-102</option>
                    )}
                  </select>
                </div>
              </div>

              {/* Active Feature: Live 4-Stage AWS Execution Pipeline */}
              <div className="bg-[#140D09] border border-[#3D2B20] rounded-xl px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[10px] text-[#9E8875] mb-2">
                  <span className="flex items-center gap-1 font-semibold uppercase tracking-wider text-[#C7B4A3]">
                    <Activity className="w-3 h-3 text-[#D97B43]" /> Live AWS Execution Pipeline
                  </span>
                  <span className="font-mono text-[#63C18D]">
                    {loading
                      ? "Executing..."
                      : latestTelemetry
                      ? `Last Turn: ${latestTelemetry.latency_ms}ms`
                      : "Standby • us-east-1"}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {PIPELINE_STEPS.map((step) => {
                    const isActive = loading && pipelineStep === step.id;
                    const isDone = !loading || pipelineStep > step.id;
                    return (
                      <div
                        key={step.id}
                        className={`px-2 py-1.5 rounded-lg border text-left transition-all ${
                          isActive
                            ? "bg-[#C86D3B]/20 border-[#D97B43] text-[#F5EBE0] animate-pulse"
                            : isDone
                            ? "bg-[#221711] border-[#4A3426] text-[#E6D5C3]"
                            : "bg-[#170F0A] border-[#2E2017] text-[#7D6A5A]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-[#D97B43]">0{step.id}</span>
                          {isDone && !loading && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#63C18D]" />
                          )}
                        </div>
                        <p className="text-[11px] font-semibold truncate">{step.title}</p>
                        <p className="text-[9px] text-[#9E8875] truncate">{step.sub}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* DTMF Keypad */}
              {showKeypad && (
                <div className="p-3 rounded-xl bg-[#140D09] border border-[#C86D3B]/50 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-[#C7B4A3]">
                    <span>Noisy Environment DTMF Fallback ({selectedOrderId})</span>
                    <button
                      onClick={() => setShowKeypad(false)}
                      className="text-[#9E8875] hover:text-[#F5EBE0]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {DTMF_OPTIONS.map((opt) => (
                      <button
                        key={opt.digit}
                        disabled={loading}
                        onClick={() =>
                          sendMessage(
                            `DTMF Press ${opt.digit}: ${opt.title}`,
                            selectedOrderId,
                            opt.digit
                          )
                        }
                        className="p-2 rounded-lg bg-[#261A13] border border-[#3D2B20] hover:border-[#D97B43] text-left transition disabled:opacity-50"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-[#E5A472]">
                            Press {opt.digit}
                          </span>
                          <span className="text-[10px] text-[#9E8875]">DTMF</span>
                        </div>
                        <p className="text-xs font-medium text-[#F5EBE0] mt-0.5">{opt.title}</p>
                        <p className="text-[10px] text-[#9E8875]">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Chat Thread */}
              <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
                {messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`p-3.5 rounded-xl text-sm border ${
                      msg.role === "user"
                        ? "bg-[#2A1D15] border-[#4F3728] ml-10 text-[#F5EBE0]"
                        : "bg-[#140D09] border-[#3D2B20] mr-6 text-[#F5EBE0]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="leading-relaxed">{msg.text}</p>
                      {msg.role === "assistant" && (
                        <button
                          onClick={() => playAudio(msg.audioBase64, msg.text)}
                          title="Replay Polly Neural Voice"
                          className="p-1.5 rounded-lg bg-[#261A13] border border-[#3D2B20] text-[#C7B4A3] hover:text-[#F0A87D] hover:border-[#C86D3B] shrink-0 transition"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {msg.action && (
                      <div className="mt-2.5 pt-2 border-t border-[#3D2B20]/80 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-[#C86D3B]/15 text-[#F0A87D] border border-[#C86D3B]/35 font-mono">
                            {msg.action}
                          </span>

                          {msg.dbMutated && (
                            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A2B22] text-[#63C18D] border border-[#2D4F3E]">
                              <CheckCircle2 className="w-3 h-3" /> DynamoDB Synced
                            </span>
                          )}

                          {msg.telemetry?.priority === "HIGH" && (
                            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#2D1712] text-[#E46F55] border border-[#522920] font-semibold">
                              <ShieldAlert className="w-3 h-3" /> HIGH PRIORITY
                              {msg.telemetry.ticket_id ? ` • ${msg.telemetry.ticket_id}` : ""}
                            </span>
                          )}

                          <span className="text-[#9E8875]">{msg.reason}</span>
                        </div>

                        {msg.telemetry && (
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#C7B4A3] bg-[#1F150F] px-2.5 py-1 rounded-md border border-[#3D2B20]/70">
                            <span className="flex items-center gap-1 text-[#E5A472]">
                              <Zap className="w-3 h-3" /> {msg.telemetry.engine}
                            </span>
                            <span>•</span>
                            <span>Order: {msg.telemetry.matched_order_id}</span>
                            <span>•</span>
                            <span>Lang: {msg.telemetry.detected_language}</span>
                            <span>•</span>
                            <span className="text-[#63C18D]">{msg.telemetry.latency_ms}ms</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {loading && (
                  <div className="text-xs text-[#E5A472] animate-pulse flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Bedrock Nova Lite & DynamoDB syncing...
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Bottom Input & One-Click Hinglish Scenarios */}
            <div className="space-y-3 pt-4 border-t border-[#3D2B20]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {SAMPLE_PROMPTS.map((sample, idx) => (
                  <button
                    key={idx}
                    disabled={loading}
                    onClick={() => sendMessage(sample.text)}
                    className="flex items-center justify-between text-left text-[11px] px-3 py-1.5 rounded-lg bg-[#261A13] border border-[#3D2B20] text-[#E6D5C3] hover:border-[#C86D3B] hover:bg-[#2F2017] transition disabled:opacity-50"
                  >
                    <span className="font-medium truncate">{sample.label}</span>
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[#140D09] text-[#D97B43] border border-[#3D2B20] shrink-0 ml-2">
                      {sample.badge}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={toggleMic}
                  title="Speak in Hindi, English, or Hinglish"
                  className={`p-3 rounded-xl border transition ${
                    listening
                      ? "bg-[#2D1712] border-[#E46F55] text-[#E46F55] animate-pulse"
                      : "bg-[#261A13] border-[#3D2B20] text-[#E6D5C3] hover:border-[#C86D3B]"
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                  placeholder="Type or speak in Hinglish (e.g., Landmark Indore 56 Dukan add kar do)..."
                  className="flex-1 bg-[#140D09] border border-[#3D2B20] rounded-xl px-4 py-2.5 text-sm text-[#F5EBE0] placeholder-[#8F7B6A] focus:outline-none focus:border-[#C86D3B]"
                />

                <button
                  onClick={() => sendMessage()}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-xl bg-[#C86D3B] hover:bg-[#DA7D49] text-[#FFF9F2] font-semibold text-sm flex items-center gap-1.5 transition disabled:opacity-50 shadow-sm"
                >
                  <Send className="w-4 h-4" />
                  <span>Resolve</span>
                </button>
              </div>
            </div>
          </section>

          {/* Right Panel: Live DynamoDB Orders + RTO Risk Meter + WhatsApp Preview */}
          <aside className="lg:col-span-5 space-y-4">
            <div className="bg-[#1C130E] border border-[#3D2B20] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#3D2B20] pb-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#F5EBE0]">
                  <Database className="w-4 h-4 text-[#63C18D]" />
                  <span>Live D2C Orders (DynamoDB)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setShowNewOrderModal((prev) => !prev)}
                    className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-[#C86D3B]/20 border border-[#C86D3B]/50 hover:bg-[#C86D3B]/30 text-[#F0A87D] transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Order</span>
                  </button>
                  <button
                    onClick={handleSeed}
                    className="text-xs px-2.5 py-1 rounded-lg bg-[#1A2B22] border border-[#2D4F3E] hover:border-[#63C18D] text-[#63C18D] transition"
                  >
                    Reset Demo
                  </button>
                  <button
                    onClick={fetchOrders}
                    title="Refresh DynamoDB"
                    className="p-1.5 rounded-lg bg-[#261A13] border border-[#3D2B20] hover:border-[#573D2E] text-[#C7B4A3]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {showNewOrderModal && (
                <form
                  onSubmit={handleCreateOrder}
                  className="p-3.5 rounded-xl bg-[#140D09] border border-[#C86D3B]/50 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between font-semibold text-[#F0A87D]">
                    <span>Create Customer Order (Auto-Selects Caller)</span>
                    <button
                      type="button"
                      onClick={() => setShowNewOrderModal(false)}
                      className="text-[#9E8875] hover:text-[#F5EBE0]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Customer Name (e.g. Aditya)"
                      value={newOrderForm.customer_name}
                      onChange={(e) =>
                        setNewOrderForm({ ...newOrderForm, customer_name: e.target.value })
                      }
                      className="bg-[#261A13] border border-[#3D2B20] rounded-lg px-2.5 py-1.5 text-[#F5EBE0] placeholder-[#8F7B6A] focus:outline-none focus:border-[#C86D3B]"
                    />
                    <input
                      required
                      placeholder="Product (e.g. Sony Headphones)"
                      value={newOrderForm.item}
                      onChange={(e) => setNewOrderForm({ ...newOrderForm, item: e.target.value })}
                      className="bg-[#261A13] border border-[#3D2B20] rounded-lg px-2.5 py-1.5 text-[#F5EBE0] placeholder-[#8F7B6A] focus:outline-none focus:border-[#C86D3B]"
                    />
                  </div>
                  <input
                    required
                    placeholder="Delivery Address (e.g. 14 Lashkar, Gwalior)"
                    value={newOrderForm.address}
                    onChange={(e) => setNewOrderForm({ ...newOrderForm, address: e.target.value })}
                    className="w-full bg-[#261A13] border border-[#3D2B20] rounded-lg px-2.5 py-1.5 text-[#F5EBE0] placeholder-[#8F7B6A] focus:outline-none focus:border-[#C86D3B]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <input
                      placeholder="Amount (₹2,499)"
                      value={newOrderForm.amount}
                      onChange={(e) => setNewOrderForm({ ...newOrderForm, amount: e.target.value })}
                      className="w-28 bg-[#261A13] border border-[#3D2B20] rounded-lg px-2.5 py-1.5 text-[#F5EBE0] focus:outline-none focus:border-[#C86D3B]"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="px-3 py-1.5 rounded-lg bg-[#C86D3B] hover:bg-[#DA7D49] text-[#FFF9F2] font-semibold transition"
                    >
                      Save & Switch Caller
                    </button>
                  </div>
                </form>
              )}

              {orders.length === 0 ? (
                <div className="p-6 text-center border border-dashed border-[#3D2B20] rounded-xl space-y-2">
                  <AlertTriangle className="w-5 h-5 text-[#E5A472] mx-auto" />
                  <p className="text-xs text-[#C7B4A3]">
                    No records in <code className="text-[#F5EBE0]">BhashaConnectOrders</code> yet.
                  </p>
                  <button
                    onClick={handleSeed}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#C86D3B] text-[#FFF9F2]"
                  >
                    Initialize Demo Orders in AWS
                  </button>
                </div>
              ) : (
                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {orders.map((ord) => {
                    const risk = computeOrderRtoRisk(ord);
                    return (
                      <div
                        key={ord.order_id}
                        onClick={() => setSelectedOrderId(ord.order_id)}
                        className={`p-3.5 rounded-xl border cursor-pointer transition ${
                          selectedOrderId === ord.order_id
                            ? "bg-[#261A13] border-[#C86D3B]"
                            : "bg-[#140D09] border-[#3D2B20] hover:border-[#573D2E]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-[#E5A472]">
                            {ord.order_id} • {ord.customer_name}
                          </span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                              ord.status === "Cancelled"
                                ? "bg-[#2D1712] text-[#E46F55] border border-[#522920]"
                                : ord.status === "Delivered"
                                ? "bg-[#1A2B22] text-[#63C18D] border border-[#2D4F3E]"
                                : "bg-[#19242E] text-[#8AB4D8] border border-[#2E4356]"
                            }`}
                          >
                            {ord.status}
                          </span>
                        </div>

                        <p className="text-xs text-[#F5EBE0] mt-1 font-medium">
                          {ord.item} <span className="text-[#C7B4A3]">({ord.amount})</span>
                        </p>

                        <p className="text-[11px] text-[#C7B4A3] mt-1 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#D97B43] shrink-0" />
                          <span>{ord.address}</span>
                        </p>

                        {/* Live RTO Risk Meter Bar */}
                        <div className="mt-2.5 space-y-1">
                          <div className="flex items-center justify-between text-[10px]">
                            <span
                              className={`font-semibold ${
                                risk.tone === "safe"
                                  ? "text-[#63C18D]"
                                  : risk.tone === "danger"
                                  ? "text-[#E46F55]"
                                  : risk.tone === "closed"
                                  ? "text-[#9E8875]"
                                  : "text-[#E5A472]"
                              }`}
                            >
                              {risk.label} ({risk.score}%)
                            </span>
                            {risk.tone === "danger" && ord.status !== "Cancelled" && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  sendMessage(
                                    `Order ${ord.order_id} ka landmark verify karke Near Main Market Square update kar do`,
                                    ord.order_id
                                  );
                                }}
                                className="flex items-center gap-0.5 text-[10px] text-[#F0A87D] hover:underline font-medium"
                              >
                                <span>Fix Landmark</span>
                                <ArrowRight className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[#120C08] overflow-hidden">
                            <div
                              style={{ width: `${risk.score}%` }}
                              className={`h-full rounded-full transition-all duration-500 ${
                                risk.tone === "safe"
                                  ? "bg-[#63C18D]"
                                  : risk.tone === "danger"
                                  ? "bg-[#E46F55]"
                                  : risk.tone === "closed"
                                  ? "bg-[#6E5D4F]"
                                  : "bg-[#D97B43]"
                              }`}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-[#3D2B20]/70 text-[11px] text-[#9E8875]">
                          <span>ETA: {ord.eta}</span>
                          <span
                            className={
                              ord.ticket_status.includes("HIGH PRIORITY")
                                ? "text-[#E46F55] font-semibold"
                                : ord.ticket_status.includes("RTO Saved")
                                ? "text-[#63C18D] font-semibold"
                                : "text-[#C7B4A3]"
                            }
                          >
                            {ord.ticket_status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Feature: Live Customer WhatsApp Confirmation Preview */}
            <div className="bg-[#1C130E] border border-[#3D2B20] rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F5EBE0]">
                  <MessageSquare className="w-3.5 h-3.5 text-[#63C18D]" />
                  <span>Customer WhatsApp Alert Preview</span>
                </div>
                <button
                  onClick={copyWhatsAppPreview}
                  className="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[#261A13] border border-[#3D2B20] text-[#C7B4A3] hover:text-[#F5EBE0] transition"
                >
                  {copiedWa ? (
                    <>
                      <Check className="w-3 h-3 text-[#63C18D]" />
                      <span className="text-[#63C18D]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy Msg</span>
                    </>
                  )}
                </button>
              </div>

              <div className="p-3 rounded-xl bg-[#131F18] border border-[#274233] text-xs text-[#DCECE2] leading-relaxed">
                <p className="text-[10px] font-semibold text-[#63C18D] mb-1">
                  ✓ BhashaConnect Verified D2C Bot • Just Now
                </p>
                <p>{whatsappPreviewText}</p>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#9E8875] pt-0.5">
                <Volume2 className="w-3.5 h-3.5 text-[#D97B43] shrink-0" />
                <span>Amazon Polly (Kajal Neural) voice + instant WhatsApp sync active.</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}