"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Mic,
  MicOff,
  Send,
  Database,
  Cpu,
  Volume2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
} from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "https://e3ibtzvoyr5uycvv7fwuytkl2u0fcxtt.lambda-url.us-east-1.on.aws";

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

interface Message {
  role: "user" | "assistant";
  text: string;
  action?: string;
  reason?: string;
  dbMutated?: boolean;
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
  { label: "Track Order (Hinglish)", order: "ORD-102", text: "Bhai mera ORD-102 abhi tak kahan pahuncha hai?" },
  { label: "Change Address (Hinglish)", order: "ORD-102", text: "Mera delivery address change karke 77 Palasia Square, Indore kar do." },
  { label: "Cancel Order (English)", order: "ORD-103", text: "Please cancel my ORD-103 keyboard order immediately." },
  { label: "Escalate Issue (Hindi)", order: "ORD-101", text: "Watch ka box damaged aaya hai, mujhe manager se baat karni hai." },
];

export default function BhashaConnectConsole() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("ORD-102");
  const [language, setLanguage] = useState<string>("Hinglish");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      text: "Namaste! Main BhashaConnect hoon. Apna order status check karne, address update karne, ya issue resolve karne ke liye bolein ya type karein.",
    },
  ]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/orders`);
      const data = await res.json();
      if (data.orders?.length) setOrders(data.orders);
    } catch (err) {
      console.error("Failed to fetch orders:", err);
    }
  }, []);

  const handleSeed = async () => {
    setLoading(true);
    try {
      await fetch(`${API_BASE}/seed`, { method: "POST" });
      await fetchOrders();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const playAudio = (base64Audio: string | null, fallbackText: string) => {
    if (base64Audio) {
      const audio = new Audio(`data:audio/mp3;base64,${base64Audio}`);
      audio.play().catch(() => {});
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const utterance = new SpeechSynthesisUtterance(fallbackText);
      utterance.lang = "hi-IN";
      window.speechSynthesis.speak(utterance);
    }
  };

  const sendMessage = async (customText?: string, customOrderId?: string) => {
    const query = (customText ?? input).trim();
    const targetOrder = customOrderId ?? selectedOrderId;
    if (!query || loading) return;

    setMessages((prev) => [...prev, { role: "user", text: `[${targetOrder}] ${query}` }]);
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
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Resolution failed");

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: data.reply,
          action: data.action,
          reason: data.reason,
          dbMutated: data.db_mutated,
        },
      ]);

      playAudio(data.audio_base64, data.reply);
      await fetchOrders();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Resolution failed";
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: `Error: ${message}. Ensure backend & DynamoDB orders are seeded.` },
      ]);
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

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30">
                AWS Winter League 2026
              </span>
              <span className="text-xs text-zinc-400">Bedrock • DynamoDB • Polly • Lambda</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight mt-1.5">
              BhashaConnect <span className="text-amber-400">AI</span>
            </h1>
            <p className="text-sm text-zinc-400">
              Autonomous Hindi, English & Hinglish customer support with live DynamoDB execution.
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 bg-[#111115] border border-zinc-800/80 rounded-2xl p-5 flex flex-col justify-between min-h-[540px]">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Cpu className="w-4 h-4 text-amber-400" />
                  <span>AI Resolution Agent</span>
                </div>
                <select
                  value={selectedOrderId}
                  onChange={(e) => setSelectedOrderId(e.target.value)}
                  className="bg-zinc-900 border border-zinc-800 text-xs rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-amber-500/50"
                >
                  <option value="ORD-101">Active Context: ORD-101</option>
                  <option value="ORD-102">Active Context: ORD-102</option>
                  <option value="ORD-103">Active Context: ORD-103</option>
                </select>
              </div>

              <div className="space-y-3 max-h-[320px] overflow-y-auto pr-1">
                {messages.map((msg, i) => (
                  <div
                    key={i}
                    className={`p-3.5 rounded-xl text-sm border ${
                      msg.role === "user"
                        ? "bg-zinc-900/90 border-zinc-800 ml-8 text-zinc-200"
                        : "bg-zinc-950 border-zinc-800/90 mr-8 text-zinc-100"
                    }`}
                  >
                    <p className="leading-relaxed">{msg.text}</p>
                    {msg.action && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono">
                          ACTION: {msg.action}
                        </span>
                        {msg.dbMutated && (
                          <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                            <CheckCircle2 className="w-3 h-3" /> DynamoDB Updated
                          </span>
                        )}
                        <span className="text-zinc-500">{msg.reason}</span>
                      </div>
                    )}
                  </div>
                ))}
                {loading && (
                  <div className="text-xs text-amber-400 animate-pulse flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Resolving & syncing DynamoDB...
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-zinc-800/80">
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_PROMPTS.map((sample, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      setSelectedOrderId(sample.order);
                      sendMessage(sample.text, sample.order);
                    }}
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
                  placeholder="Type or speak in Hinglish (e.g., ORD-102 ka address change karo)..."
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
                <span>Live Amazon DynamoDB Table</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleSeed}
                  className="text-xs px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-emerald-300 transition"
                >
                  Seed Orders
                </button>
                <button
                  onClick={fetchOrders}
                  className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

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
              <div className="space-y-3">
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
                    <p className="text-xs text-zinc-300 mt-1">{ord.item} ({ord.amount})</p>
                    <p className="text-[11px] text-zinc-400 mt-1">📍 {ord.address}</p>
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-zinc-800/60 text-[11px] text-zinc-500">
                      <span>ETA: {ord.eta}</span>
                      <span className="text-zinc-300">Ticket: {ord.ticket_status}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800/80 text-[11px] text-zinc-400 flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Voice synthesis powered by Amazon Polly (Kajal Neural) with Web Speech fallback.</span>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}