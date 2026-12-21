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
    label: "Prevent RTO (Change Address)",
    text: "Bhai main office mein hoon, delivery address badal ke 77 Palasia Square Indore kar do.",
  },
  {
    label: "Track Latest Order",
    text: "Mera naya order abhi tak kahan pahuncha hai aur kab deliver hoga?",
  },
  {
    label: "Instant Cancel & Refund",
    text: "Please cancel my keyboard order immediately and initiate refund.",
  },
  {
    label: "Escalate Damaged Item",
    text: "Watch ka box damaged aaya hai, mujhe manager se turant baat karni hai!",
  },
];

const DTMF_OPTIONS = [
  { digit: "1", title: "Track Status", desc: "Live status & ETA" },
  { digit: "2", title: "Check Address", desc: "Verify drop location" },
  { digit: "3", title: "Cancel & Refund", desc: "Instant cancellation" },
  { digit: "9", title: "Priority Agent", desc: "Raise human ticket" },
];

export default function BhashaConnectConsole() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("ORD-102");
  const [language, setLanguage] = useState<string>("Hinglish");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [showKeypad, setShowKeypad] = useState<boolean>(false);
  const [showNewOrderModal, setShowNewOrderModal] = useState<boolean>(false);
  const [resolvedCount, setResolvedCount] = useState<number>(0);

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
      text: "Namaste! Main BhashaConnect AI hoon—Indian D2C orders ke liye autonomous Hinglish voice support. Apne active order ka status poochein, delivery address badlein (RTO bachane ke liye), ya naya order add karke test karein.",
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
          text: `Error: ${message}. Click "Reset Demo" on the right panel to initialize orders.`,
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
            text: `Active Caller switched to ${data.order.customer_name} (${data.order.order_id} • ${data.order.item}). Ab aap is order ke baare mein kuch bhi pooch ya update kar sakte hain!`,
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

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-5">
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30">
                D2C RTO & Support Automation
              </span>
              <span className="text-xs text-zinc-400">
                Amazon Nova Lite • DynamoDB • Polly Neural • Lambda
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1.5">
              BhashaConnect <span className="text-amber-400">AI</span>
            </h1>
            <p className="text-sm text-zinc-400 mt-0.5">
              Solves Tier-2/3 Hinglish call-center overload & Return-to-Origin (RTO) losses with autonomous voice actions.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {["Hinglish", "Hindi", "English"].map((lang) => (
              <button
                key={lang}
                onClick={() => setLanguage(lang)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition ${
                  language === lang
                    ? "bg-amber-500/15 border-amber-500/50 text-amber-300"
                    : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                }`}
              >
                {lang}
              </button>
            ))}
          </div>
        </header>

        {/* Live Business Impact Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-[#111115] border border-zinc-800/80 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-zinc-500">Zero-Human Resolutions</p>
              <p className="text-xl font-bold text-zinc-100 mt-0.5">{resolvedCount} Queries</p>
            </div>
            <Bot className="w-5 h-5 text-amber-400" />
          </div>
          <div className="bg-[#111115] border border-zinc-800/80 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-zinc-500">RTO Deliveries Saved</p>
              <p className="text-xl font-bold text-emerald-400 mt-0.5">{rtoSavedCount} Orders</p>
            </div>
            <Truck className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="bg-[#111115] border border-zinc-800/80 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-zinc-500">Priority Human Tickets</p>
              <p className="text-xl font-bold text-red-400 mt-0.5">{escalatedCount} Escalated</p>
            </div>
            <ShieldAlert className="w-5 h-5 text-red-400" />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 bg-[#111115] border border-zinc-800/80 rounded-2xl p-5 flex flex-col justify-between min-h-[560px]">
            <div className="space-y-3.5">
              {/* Active Caller Context Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-950 border border-zinc-800/90 rounded-xl px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs">
                  <PhoneCall className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="text-zinc-400">Active Caller:</span>
                  {activeOrder ? (
                    <span className="font-semibold text-zinc-100">
                      {activeOrder.customer_name}{" "}
                      <span className="text-amber-400 font-mono">({activeOrder.order_id})</span>
                    </span>
                  ) : (
                    <span className="text-zinc-300">{selectedOrderId}</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowKeypad((prev) => !prev)}
                    className={`flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border transition ${
                      showKeypad
                        ? "bg-amber-500/15 border-amber-500/50 text-amber-300"
                        : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <Hash className="w-3.5 h-3.5" />
                    <span>IVR Keypad</span>
                  </button>

                  <select
                    value={selectedOrderId}
                    onChange={(e) => setSelectedOrderId(e.target.value)}
                    className="bg-zinc-900 border border-zinc-800 text-xs rounded-lg px-2.5 py-1 text-zinc-200 focus:outline-none focus:border-amber-500/50"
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

              {showKeypad && (
                <div className="p-3 rounded-xl bg-zinc-950 border border-amber-500/30 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Noisy Environment DTMF Fallback ({selectedOrderId})</span>
                    <button
                      onClick={() => setShowKeypad(false)}
                      className="text-zinc-500 hover:text-zinc-300"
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
                        className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-amber-500/50 text-left transition disabled:opacity-50"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-amber-400">
                            Press {opt.digit}
                          </span>
                          <span className="text-[10px] text-zinc-500">DTMF</span>
                        </div>
                        <p className="text-xs font-medium text-zinc-200 mt-0.5">{opt.title}</p>
                        <p className="text-[10px] text-zinc-500">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                {messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`p-3.5 rounded-xl text-sm border ${
                      msg.role === "user"
                        ? "bg-zinc-900/90 border-zinc-800 ml-10 text-zinc-200"
                        : "bg-zinc-950 border-zinc-800/90 mr-6 text-zinc-100"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="leading-relaxed">{msg.text}</p>
                      {msg.role === "assistant" && (
                        <button
                          onClick={() => playAudio(msg.audioBase64, msg.text)}
                          title="Replay Voice"
                          className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-amber-300 hover:border-amber-500/40 shrink-0 transition"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {msg.action && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/80 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono">
                            {msg.action}
                          </span>

                          {msg.dbMutated && (
                            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                              <CheckCircle2 className="w-3 h-3" /> DynamoDB Synced
                            </span>
                          )}

                          {msg.telemetry?.priority === "HIGH" && (
                            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30 font-semibold">
                              <ShieldAlert className="w-3 h-3" /> HIGH PRIORITY
                              {msg.telemetry.ticket_id ? ` • ${msg.telemetry.ticket_id}` : ""}
                            </span>
                          )}

                          <span className="text-zinc-500">{msg.reason}</span>
                        </div>

                        {msg.telemetry && (
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-zinc-400 bg-zinc-900/70 px-2.5 py-1 rounded-md border border-zinc-800/70">
                            <span className="flex items-center gap-1 text-amber-400/90">
                              <Zap className="w-3 h-3" /> {msg.telemetry.engine}
                            </span>
                            <span>•</span>
                            <span>Order: {msg.telemetry.matched_order_id}</span>
                            <span>•</span>
                            <span>Lang: {msg.telemetry.detected_language}</span>
                            <span>•</span>
                            <span className="text-emerald-400">{msg.telemetry.latency_ms}ms</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {loading && (
                  <div className="text-xs text-amber-400 animate-pulse flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Resolving & syncing DynamoDB...
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-zinc-800/80">
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_PROMPTS.map((sample, idx) => (
                  <button
                    key={idx}
                    onClick={() => sendMessage(sample.text)}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 hover:border-amber-500/40 hover:text-amber-300 transition"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={toggleMic}
                  title="Speak in Hindi, English, or Hinglish"
                  className={`p-3 rounded-xl border transition ${
                    listening
                      ? "bg-red-500/20 border-red-500/60 text-red-400 animate-pulse"
                      : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-amber-500/40"
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                  placeholder="Type or speak naturally (e.g., Mera naya order check karo / Address Indore kar do)..."
                  className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-amber-500/50"
                />

                <button
                  onClick={() => sendMessage()}
                  disabled={loading}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>Resolve</span>
                </button>
              </div>
            </div>
          </section>

          <aside className="lg:col-span-5 bg-[#111115] border border-zinc-800/80 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Database className="w-4 h-4 text-emerald-400" />
                <span>Live D2C Orders (DynamoDB)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowNewOrderModal((prev) => !prev)}
                  className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25 text-amber-300 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Order</span>
                </button>
                <button
                  onClick={handleSeed}
                  className="text-xs px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-emerald-300 transition"
                >
                  Reset Demo
                </button>
                <button
                  onClick={fetchOrders}
                  title="Refresh DynamoDB"
                  className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {showNewOrderModal && (
              <form
                onSubmit={handleCreateOrder}
                className="p-3.5 rounded-xl bg-zinc-950 border border-amber-500/40 space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between font-semibold text-amber-300">
                  <span>Create Customer Order (Auto-Selects Caller)</span>
                  <button
                    type="button"
                    onClick={() => setShowNewOrderModal(false)}
                    className="text-zinc-500 hover:text-zinc-300"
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
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-amber-500/50"
                  />
                  <input
                    required
                    placeholder="Product (e.g. Sony Headphones)"
                    value={newOrderForm.item}
                    onChange={(e) => setNewOrderForm({ ...newOrderForm, item: e.target.value })}
                    className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-amber-500/50"
                  />
                </div>
                <input
                  required
                  placeholder="Delivery Address (e.g. 14 Lashkar, Gwalior)"
                  value={newOrderForm.address}
                  onChange={(e) => setNewOrderForm({ ...newOrderForm, address: e.target.value })}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-amber-500/50"
                />
                <div className="flex items-center justify-between gap-2">
                  <input
                    placeholder="Amount (₹2,499)"
                    value={newOrderForm.amount}
                    onChange={(e) => setNewOrderForm({ ...newOrderForm, amount: e.target.value })}
                    className="w-28 bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-amber-500/50"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold transition"
                  >
                    Save & Switch Caller
                  </button>
                </div>
              </form>
            )}

            {orders.length === 0 ? (
              <div className="p-6 text-center border border-dashed border-zinc-800 rounded-xl space-y-2">
                <AlertTriangle className="w-5 h-5 text-amber-400 mx-auto" />
                <p className="text-xs text-zinc-400">
                  No records in <code className="text-zinc-200">BhashaConnectOrders</code> yet.
                </p>
                <button
                  onClick={handleSeed}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500 text-zinc-950"
                >
                  Initialize Demo Orders in AWS
                </button>
              </div>
            ) : (
              <div className="space-y-3 max-h-[410px] overflow-y-auto pr-1">
                {orders.map((ord) => (
                  <div
                    key={ord.order_id}
                    onClick={() => setSelectedOrderId(ord.order_id)}
                    className={`p-3.5 rounded-xl border cursor-pointer transition ${
                      selectedOrderId === ord.order_id
                        ? "bg-zinc-900/90 border-amber-500/50"
                        : "bg-zinc-950 border-zinc-800/80 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-amber-400">
                        {ord.order_id} • {ord.customer_name}
                      </span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                          ord.status === "Cancelled"
                            ? "bg-red-500/10 text-red-400 border border-red-500/20"
                            : ord.status === "Delivered"
                            ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            : "bg-blue-500/10 text-blue-300 border border-blue-500/20"
                        }`}
                      >
                        {ord.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 mt-1">
                      {ord.item} ({ord.amount})
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-1">📍 {ord.address}</p>
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-zinc-800/60 text-[11px] text-zinc-500">
                      <span>ETA: {ord.eta}</span>
                      <span
                        className={
                          ord.ticket_status.includes("HIGH PRIORITY")
                            ? "text-red-400 font-semibold"
                            : ord.ticket_status.includes("RTO Saved")
                            ? "text-emerald-400 font-semibold"
                            : "text-zinc-300"
                        }
                      >
                        {ord.ticket_status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800/80 text-[11px] text-zinc-400 flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Voice synthesis powered by Amazon Polly (Kajal Neural) with Web Speech fallback.
              </span>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}