"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search, ShoppingCart, UserRound, Globe2, Package, ChevronDown, Menu, X,
  Heart, Star, Truck, ShieldCheck, RotateCcw, Headphones, Mic, MicOff, Send,
  Volume2, Sparkles, MapPin, CheckCircle2, AlertTriangle, Activity, Zap,
  MessageCircle, ArrowRight, Plus, Minus, SlidersHorizontal, Tag, Clock3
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

type Product = {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  mrp: number;
  rating: number;
  reviews: string;
  delivery: string;
  image: string;
  tag?: string;
};

const PRODUCTS: Product[] = [
  { id: "p1", name: "Wireless Earbuds Pro", category: "Electronics", description: "Noise cancellation · Long battery", price: 2999, mrp: 4999, rating: 4.5, reviews: "12.4k", delivery: "Delivery by Dec 28", image: "🎧", tag: "Bestseller" },
  { id: "p2", name: "Smart Watch Ultra", category: "Electronics", description: "Fitness · AMOLED display", price: 3499, mrp: 5499, rating: 4.6, reviews: "8.7k", delivery: "Delivery by Dec 27", image: "⌚", tag: "Top rated" },
  { id: "p3", name: "Power Bank 20000mAh", category: "Electronics", description: "Fast charging · Type-C", price: 999, mrp: 1999, rating: 4.4, reviews: "22.1k", delivery: "Delivery by Dec 27", image: "🔋", tag: "Great value" },
  { id: "p4", name: "Everyday Sports Shoes", category: "Fashion", description: "Lightweight · Everyday comfort", price: 1799, mrp: 3299, rating: 4.5, reviews: "17.6k", delivery: "Delivery by Dec 28", image: "👟", tag: "Popular" },
  { id: "p5", name: "Minimal Desk Lamp", category: "Home & Living", description: "Warm light · Adjustable neck", price: 849, mrp: 1299, rating: 4.3, reviews: "3.2k", delivery: "Delivery by Dec 29", image: "💡" },
  { id: "p6", name: "Daily Care Gift Set", category: "Beauty", description: "Everyday essentials · 4-piece set", price: 699, mrp: 999, rating: 4.2, reviews: "5.1k", delivery: "Delivery by Dec 29", image: "🧴" },
  { id: "p7", name: "Classic Travel Backpack", category: "Fashion", description: "Lightweight · Laptop sleeve", price: 1299, mrp: 2199, rating: 4.4, reviews: "6.8k", delivery: "Delivery by Dec 28", image: "🎒" },
  { id: "p8", name: "Insulated Steel Bottle", category: "Home & Living", description: "Keeps drinks cool · 750ml", price: 499, mrp: 899, rating: 4.3, reviews: "9.4k", delivery: "Delivery by Dec 27", image: "🧊" },
];

const CATEGORIES = ["All", "Electronics", "Fashion", "Home & Living", "Beauty"];
const SAMPLE_PROMPTS = [
  { label: "Track my order", text: "Mera order kahan tak pahuncha hai?" },
  { label: "Return / refund", text: "Mujhe apne order ke liye return ya refund raise karna hai." },
  { label: "Delivery issue", text: "Courier ne delivery attempt mark kiya lekin mujhe call nahi aaya." },
  { label: "Update address", text: "Mujhe apne order ka delivery address update karna hai." },
];

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function BhashaConnectStorefront() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [language, setLanguage] = useState("Hinglish");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState("featured");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [trackingId, setTrackingId] = useState("");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([{
    role: "assistant",
    text: "Namaste! Main BhashaConnect AI hoon. Aap order track kar sakte hain, delivery issue report kar sakte hain, ya product ke baare mein pooch sakte hain."
  }]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [resolvedCount, setResolvedCount] = useState(0);
  const [latestTelemetry, setLatestTelemetry] = useState<Telemetry | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/orders`);
      if (!res.ok) throw new Error("Orders could not be loaded");
      const data = await res.json();
      if (Array.isArray(data.orders)) {
        setOrders(data.orders);
        setSelectedOrderId((current) =>
          current && data.orders.some((o: Order) => o.order_id === current)
            ? current
            : data.orders[0]?.order_id || ""
        );
      }
    } catch (error) {
      console.error("Failed to fetch orders:", error);
    }
  }, []);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);

  const activeOrder = orders.find((o) => o.order_id === selectedOrderId);
  const cartCount = Object.values(cart).reduce((sum, qty) => sum + qty, 0);
  const cartTotal = PRODUCTS.reduce((sum, p) => sum + p.price * (cart[p.id] || 0), 0);

  const visibleProducts = useMemo(() => {
    let list = PRODUCTS.filter((p) =>
      (category === "All" || p.category === category) &&
      `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(search.toLowerCase())
    );
    if (sort === "price-low") list = [...list].sort((a, b) => a.price - b.price);
    if (sort === "price-high") list = [...list].sort((a, b) => b.price - a.price);
    if (sort === "rating") list = [...list].sort((a, b) => b.rating - a.rating);
    return list;
  }, [category, search, sort]);

  const addToCart = (id: string) => setCart((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  const changeQty = (id: string, delta: number) =>
    setCart((prev) => {
      const next = { ...prev, [id]: Math.max(0, (prev[id] || 0) + delta) };
      if (!next[id]) delete next[id];
      return next;
    });
  const toggleWishlist = (id: string) =>
    setWishlist((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  const playAudio = (base64Audio: string | null | undefined, fallbackText: string) => {
    if (base64Audio) {
      const audio = new Audio(`data:audio/mp3;base64,${base64Audio}`);
      audio.play().catch(() => {});
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(fallbackText);
      utterance.lang = language === "English" ? "en-IN" : "hi-IN";
      window.speechSynthesis.speak(utterance);
    }
  };

  const sendMessage = async (customText?: string, orderId?: string) => {
    const query = (customText ?? input).trim();
    if (!query || loading) return;
    const targetOrder = orderId || selectedOrderId || orders[0]?.order_id || "";
    const history = messages.slice(-4).map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: "user", text: query }]);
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
          dtmf_digit: null,
          history,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Resolution failed");
      if (data.telemetry?.matched_order_id) setSelectedOrderId(data.telemetry.matched_order_id);
      setResolvedCount((n) => n + 1);
      setLatestTelemetry(data.telemetry || null);
      setMessages((prev) => [...prev, {
        role: "assistant",
        text: data.reply,
        action: data.action,
        reason: data.reason,
        dbMutated: data.db_mutated,
        telemetry: data.telemetry,
        audioBase64: data.audio_base64,
      }]);
      playAudio(data.audio_base64, data.reply);
      await fetchOrders();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Resolution failed";
      setMessages((prev) => [...prev, {
        role: "assistant",
        text: `Sorry, request complete nahi ho payi: ${message}. Please thodi der baad try karein.`
      }]);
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
      alert("Voice input requires Chrome or Edge.");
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

  const trackOrder = () => {
    const found = orders.find((o) => o.order_id.toLowerCase() === trackingId.trim().toLowerCase());
    if (found) {
      setSelectedOrderId(found.order_id);
      setTrackingOpen(false);
      setSupportOpen(true);
      sendMessage(`Please track my order ${found.order_id}`, found.order_id);
    } else {
      setSelectedOrderId("");
      setSupportOpen(true);
      sendMessage(`Please check order ${trackingId.trim()} and help me track it.`);
      setTrackingOpen(false);
    }
  };

  const scrollToProducts = () => document.getElementById("products")?.scrollIntoView({ behavior: "smooth" });

  return (
    <main className="min-h-screen bg-[#140E0A] text-[#F5EBE0] selection:bg-[#C86D3B]/30">
      {/* Utility/header */}
      <div className="bg-[#100A07] border-b border-[#3D2B20]">
        <div className="mx-auto max-w-[1440px] px-4 lg:px-7 py-3 flex flex-wrap items-center gap-4">
          <a href="#" className="flex items-center gap-3 min-w-[210px]">
            <div className="h-11 w-11 rounded-xl bg-[#C86D3B] text-[#170D08] grid place-items-center font-black text-xl">B</div>
            <div>
              <div className="font-extrabold text-xl tracking-tight">BhashaConnect <span className="text-[#DE7E49]">AI</span></div>
              <div className="text-[11px] text-[#C4B09D]">Shop in your language</div>
            </div>
          </a>

          <div className="flex-1 min-w-[230px] flex">
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && scrollToProducts()}
              placeholder="Search products, brands and more..."
              className="w-full bg-[#1F1611] border border-[#5C3D2E] rounded-l-xl px-4 py-3 text-sm outline-none focus:border-[#C86D3B] placeholder:text-[#8F7D6D]" />
            <button onClick={scrollToProducts} className="bg-[#C86D3B] hover:bg-[#DE7E49] px-5 rounded-r-xl text-[#1A0E08]"><Search size={19}/></button>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <select value={language} onChange={(e) => setLanguage(e.target.value)}
              className="bg-[#1F1611] border border-[#3D2B20] rounded-lg px-3 py-2.5 text-xs outline-none">
              <option>Hinglish</option><option>Hindi</option><option>English</option>
            </select>
            <div className="relative">
              <button onClick={() => setAccountOpen(!accountOpen)} className="flex items-center gap-2 p-2 rounded-lg hover:bg-[#1F1611] text-sm"><UserRound size={18}/><span className="hidden sm:inline">Account</span><ChevronDown size={14}/></button>
              {accountOpen && <div className="absolute right-0 top-12 z-30 w-52 rounded-xl border border-[#5C3D2E] bg-[#1F1611] p-2 shadow-2xl">
                <button onClick={() => { setTrackingOpen(true); setAccountOpen(false); }} className="w-full text-left p-2 rounded-lg hover:bg-[#302017] text-sm">Your orders</button>
                <button onClick={() => { setSupportOpen(true); setAccountOpen(false); }} className="w-full text-left p-2 rounded-lg hover:bg-[#302017] text-sm">AI customer support</button>
                <p className="px-2 pt-2 text-[10px] text-[#9F8A78]">Demo storefront · Account sign-in not connected</p>
              </div>}
            </div>
            <button onClick={() => setCartOpen(true)} className="relative flex items-center gap-2 p-2 rounded-lg hover:bg-[#1F1611] text-sm">
              <ShoppingCart size={20}/><span className="hidden sm:inline">Cart</span>
              {cartCount > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-[#C86D3B] text-[#170D08] text-[10px] font-bold grid place-items-center">{cartCount}</span>}
            </button>
          </div>
        </div>
      </div>

      {/* Category navigation */}
      <nav className="border-b border-[#3D2B20] bg-[#1A110C]">
        <div className="mx-auto max-w-[1440px] px-4 lg:px-7 flex items-center gap-1 overflow-x-auto">
          <button onClick={() => setMobileMenu(!mobileMenu)} className="lg:hidden p-3"><Menu size={18}/></button>
          <button onClick={() => { setCategory("All"); scrollToProducts(); }} className="whitespace-nowrap px-4 py-3 text-sm font-semibold bg-[#3B2417] text-[#F5EBE0] rounded-t-lg">All Categories <ChevronDown className="inline ml-1" size={14}/></button>
          {CATEGORIES.slice(1).map((c) => <button key={c} onClick={() => { setCategory(c); scrollToProducts(); }} className={`whitespace-nowrap px-4 py-3 text-sm transition hover:text-[#DE7E49] ${category === c ? "text-[#DE7E49]" : "text-[#D1BFAE]"}`}>{c}</button>)}
          <button onClick={() => setTrackingOpen(true)} className="ml-auto whitespace-nowrap flex items-center gap-2 px-4 py-2 my-1 rounded-lg border border-[#8B4A27] text-[#F0B18A] hover:bg-[#3B2417] text-sm"><Package size={16}/> Track Your Order <ArrowRight size={14}/></button>
        </div>
        {mobileMenu && <div className="lg:hidden px-4 pb-3 flex flex-wrap gap-2">{CATEGORIES.map((c) => <button key={c} onClick={() => { setCategory(c); setMobileMenu(false); }} className="px-3 py-2 rounded-lg bg-[#2A1B12] text-xs">{c}</button>)}</div>}
      </nav>

      <div className="mx-auto max-w-[1440px] px-4 lg:px-7 py-5 space-y-6">
        {/* Hero */}
        <section className="relative overflow-hidden rounded-2xl border border-[#6A3A20] bg-[radial-gradient(ellipse_at_72%_45%,#8D431F_0%,#3C1D10_42%,#1B100A_78%)] min-h-[265px]">
          <div className="absolute inset-0 opacity-20" style={{ backgroundImage: "linear-gradient(110deg, transparent 40%, #DE7E49 40.2%, transparent 40.6%), repeating-linear-gradient(90deg, transparent 0 60px, #9B542D 61px, transparent 62px)" }}/>
          <div className="relative z-10 grid md:grid-cols-[1.1fr_.9fr] items-center min-h-[265px]">
            <div className="p-7 md:p-10">
              <p className="text-xs font-bold tracking-[.2em] uppercase text-[#F0A16D]">Smart shopping. Smarter AI.</p>
              <h1 className="mt-3 text-4xl md:text-5xl font-black leading-[1.05] max-w-xl">Discover more.<br/>Shop better.</h1>
              <p className="mt-4 text-sm md:text-base text-[#E2C8B2] max-w-md">Find everyday favourites and get shopping support in the language you’re comfortable with.</p>
              <button onClick={scrollToProducts} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#C86D3B] hover:bg-[#DE7E49] px-5 py-3 font-bold text-sm text-[#1B100A]">Explore products <ArrowRight size={17}/></button>
            </div>
            <div className="hidden md:flex items-center justify-center gap-4 pr-8">
              <div className="text-7xl drop-shadow-2xl">🎧</div><div className="text-8xl drop-shadow-2xl">⌚</div><div className="text-7xl drop-shadow-2xl">📱</div>
            </div>
          </div>
        </section>

        {/* Category chips */}
        <section className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {[
            ["⚡","Top Deals","All"],["🎧","Electronics","Electronics"],["👟","Fashion","Fashion"],["🛋️","Home & Living","Home & Living"],["✨","Beauty","Beauty"]
          ].map(([emoji, label, value]) => <button key={label} onClick={() => { setCategory(value); scrollToProducts(); }} className={`flex items-center gap-3 p-3 rounded-xl border transition ${category === value ? "border-[#C86D3B] bg-[#3A2115]" : "border-[#3D2B20] bg-[#1F1611] hover:border-[#8B5639]"}`}>
            <span className="h-10 w-10 rounded-full bg-[#342015] grid place-items-center text-xl">{emoji}</span><span className="text-sm font-semibold">{label}</span>
          </button>)}
        </section>

        {/* Products + AI helper */}
        <section id="products" className="grid lg:grid-cols-[1fr_330px] gap-5 items-start scroll-mt-5">
          <div>
            <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
              <div><p className="text-[11px] uppercase tracking-[.18em] text-[#C88A61]">Curated for you</p><h2 className="text-2xl font-extrabold mt-1">Top picks for you</h2><p className="text-xs text-[#A99583] mt-1">{visibleProducts.length} demo products · Browse the sample catalogue</p></div>
              <div className="flex items-center gap-2 text-xs text-[#C4B09D]"><SlidersHorizontal size={15}/><select value={sort} onChange={(e) => setSort(e.target.value)} className="bg-[#1F1611] border border-[#3D2B20] rounded-lg px-3 py-2 outline-none"><option value="featured">Featured</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option><option value="rating">Customer rating</option></select></div>
            </div>
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {visibleProducts.map((p) => {
                const discount = Math.round((1 - p.price / p.mrp) * 100);
                return <article key={p.id} className="group rounded-xl border border-[#4A3021] bg-[#1F1611] overflow-hidden hover:border-[#B66A40] hover:-translate-y-0.5 transition">
                  <div className="relative h-40 bg-[radial-gradient(circle_at_50%_45%,#56321F,#24170F_70%)] flex items-center justify-center">
                    <span className="text-7xl drop-shadow-xl group-hover:scale-110 transition-transform">{p.image}</span>
                    <span className="absolute top-3 left-3 rounded-md bg-[#2E5A44] text-[#E5F3E9] text-[10px] font-bold px-2 py-1">-{discount}%</span>
                    {p.tag && <span className="absolute bottom-3 left-3 text-[10px] text-[#F4C19F] bg-[#6A3922]/80 rounded px-2 py-1">{p.tag}</span>}
                    <button onClick={() => toggleWishlist(p.id)} aria-label="Toggle wishlist" className="absolute top-3 right-3 p-2 rounded-full bg-[#140E0A]/75 hover:bg-[#4B2818]">{<Heart size={17} className={wishlist.includes(p.id) ? "fill-[#DE7E49] text-[#DE7E49]" : "text-[#EAD8C8]"}/>}</button>
                  </div>
                  <div className="p-3.5">
                    <p className="text-[10px] text-[#C88A61] uppercase tracking-wider">{p.category}</p>
                    <h3 className="font-bold text-sm mt-1 min-h-10">{p.name}</h3>
                    <p className="text-[11px] text-[#BDA995] min-h-7">{p.description}</p>
                    <div className="flex items-center gap-1 mt-2 text-xs text-[#F2B56C]"><Star size={13} className="fill-current"/><b>{p.rating}</b><span className="text-[#9F8A78]">({p.reviews})</span></div>
                    <div className="flex items-baseline gap-2 mt-2"><span className="text-lg font-extrabold">{money(p.price)}</span><span className="text-[11px] line-through text-[#9F8A78]">{money(p.mrp)}</span></div>
                    <p className="flex items-center gap-1 text-[10px] text-[#9FC4A9] mt-2"><Truck size={12}/>{p.delivery}</p>
                    {cart[p.id] ? <div className="mt-3 flex items-center justify-between rounded-lg border border-[#8D4D2B] bg-[#2D1B11] p-1.5"><button onClick={() => changeQty(p.id, -1)} className="p-1.5 rounded hover:bg-[#52301D]"><Minus size={15}/></button><span className="text-sm font-bold">{cart[p.id]} in cart</span><button onClick={() => changeQty(p.id, 1)} className="p-1.5 rounded hover:bg-[#52301D]"><Plus size={15}/></button></div> : <button onClick={() => addToCart(p.id)} className="mt-3 w-full rounded-lg bg-[#C86D3B] hover:bg-[#DE7E49] text-[#1A0E08] font-bold text-xs py-2.5 flex items-center justify-center gap-2"><ShoppingCart size={15}/> Add to cart</button>}
                  </div>
                </article>;
              })}
            </div>
            {visibleProducts.length === 0 && <div className="rounded-xl border border-dashed border-[#5C3D2E] p-10 text-center text-sm text-[#BDA995]">No products match your search. Try another keyword or category.</div>}
          </div>

          {/* AI shopping assistant */}
          <aside className="lg:sticky lg:top-4 rounded-2xl border border-[#704126] bg-[#1F1611] overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-[#3D2B20] bg-[#29190F]">
              <div className="flex items-center gap-2"><div className="h-9 w-9 rounded-full bg-[#C86D3B] text-[#1A0E08] grid place-items-center"><Sparkles size={18}/></div><div><h3 className="font-bold text-sm">BhashaConnect AI</h3><p className="text-[10px] text-[#9FC4A9]">● Support assistant</p></div></div>
              <button onClick={() => setSupportOpen(false)} className="text-[#BDA995] hover:text-white"><X size={17}/></button>
            </div>
            <div className="p-3 space-y-3">
              <div className="rounded-xl bg-[#2B1D14] p-3 text-xs leading-relaxed text-[#EAD8C8]">Namaste! Main aapki shopping mein help kar sakta hoon. Product suggestions ya order support chahiye?</div>
              <div className="flex flex-wrap gap-1.5">{SAMPLE_PROMPTS.map((s) => <button key={s.label} disabled={loading} onClick={() => { setSupportOpen(true); sendMessage(s.text); }} className="rounded-full border border-[#5C3D2E] px-2.5 py-1.5 text-[10px] text-[#E2C8B2] hover:border-[#C86D3B] disabled:opacity-50">{s.label}</button>)}</div>
              <button onClick={() => setSupportOpen(true)} className="w-full rounded-lg border border-[#8D4D2B] py-2 text-xs font-semibold text-[#F0B18A] hover:bg-[#382116]">Open full AI support chat <ArrowRight size={13} className="inline ml-1"/></button>
            </div>
            <div className="px-3 pb-3 text-[10px] text-[#9F8A78] flex items-center gap-1"><Activity size={12}/> {latestTelemetry ? `${latestTelemetry.engine} · ${latestTelemetry.latency_ms}ms` : "AI support connected when you send a request"}</div>
          </aside>
        </section>

        {/* Trust strip */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {([
            [ShieldCheck,"Secure & trusted","Your data is handled carefully"],
            [Truck,"Delivery updates","Check order status with AI"],
            [RotateCcw,"Returns assistance","Get help with return requests"],
            [Headphones,"Language-first support","Hinglish, Hindi and English"]
          ] as Array<[React.ElementType, string, string]>).map(([Icon, title, desc]) => <div key={title} className="flex items-center gap-3 rounded-xl border border-[#3D2B20] bg-[#1F1611] p-4"><div className="text-[#DE7E49]"><Icon size={23}/></div><div><p className="text-xs font-bold">{title}</p><p className="text-[10px] text-[#A99583] mt-1">{desc}</p></div></div>)}
        </section>
      </div>

      {/* Footer */}
      <footer className="border-t border-[#3D2B20] bg-[#100A07] mt-8">
        <div className="mx-auto max-w-[1440px] px-4 lg:px-7 py-6 flex flex-wrap justify-between gap-3 text-xs text-[#A99583]">
          <span>© {new Date().getFullYear()} BhashaConnect AI · Demo storefront</span>
          <span>Product catalogue and cart are demo-only; checkout/payment is not connected.</span>
        </div>
      </footer>

      {/* Cart drawer */}
      {cartOpen && <div className="fixed inset-0 z-50 bg-black/65 flex justify-end" onClick={() => setCartOpen(false)}>
        <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md h-full bg-[#1F1611] border-l border-[#5C3D2E] p-5 overflow-y-auto">
          <div className="flex justify-between items-center border-b border-[#3D2B20] pb-4"><h2 className="text-xl font-bold">Your cart <span className="text-sm text-[#A99583]">({cartCount})</span></h2><button onClick={() => setCartOpen(false)}><X/></button></div>
          <div className="space-y-3 py-4">{PRODUCTS.filter((p) => cart[p.id]).map((p) => <div key={p.id} className="flex gap-3 border-b border-[#3D2B20] pb-3"><div className="w-16 h-16 rounded-lg bg-[#382419] grid place-items-center text-3xl">{p.image}</div><div className="flex-1"><p className="text-sm font-bold">{p.name}</p><p className="text-xs text-[#C4B09D] mt-1">{money(p.price)}</p><div className="flex items-center gap-3 mt-2"><button onClick={() => changeQty(p.id,-1)}><Minus size={14}/></button><span className="text-xs">{cart[p.id]}</span><button onClick={() => changeQty(p.id,1)}><Plus size={14}/></button></div></div><b className="text-sm">{money(p.price * cart[p.id])}</b></div>)}</div>
          <div className="border-t border-[#3D2B20] pt-4 flex justify-between font-bold"><span>Subtotal</span><span>{money(cartTotal)}</span></div>
          <p className="text-[11px] text-[#A99583] mt-3">This is a frontend demo cart. No checkout, payment, or order placement API is configured.</p>
          <button onClick={() => setCartOpen(false)} className="w-full mt-5 rounded-lg bg-[#C86D3B] text-[#1A0E08] font-bold py-3">Continue browsing</button>
        </div>
      </div>}

      {/* Track order modal */}
      {trackingOpen && <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" onClick={() => setTrackingOpen(false)}>
        <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl border border-[#704126] bg-[#1F1611] p-6">
          <div className="flex justify-between items-center"><h2 className="text-lg font-bold">Track your order</h2><button onClick={() => setTrackingOpen(false)}><X size={18}/></button></div>
          <p className="text-xs text-[#BDA995] mt-2">Enter the order ID associated with your purchase.</p>
          <input value={trackingId} onChange={(e) => setTrackingId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && trackOrder()} placeholder="e.g. ORD-102" className="w-full mt-4 rounded-lg bg-[#140E0A] border border-[#5C3D2E] px-3 py-3 text-sm outline-none focus:border-[#C86D3B]"/>
          {orders.length > 0 && <div className="mt-3"><p className="text-[10px] text-[#9F8A78] mb-2">Available demo orders</p><div className="flex flex-wrap gap-2">{orders.slice(0,5).map((o) => <button key={o.order_id} onClick={() => setTrackingId(o.order_id)} className="rounded-md border border-[#5C3D2E] px-2 py-1 text-[10px] hover:border-[#C86D3B]">{o.order_id}</button>)}</div></div>}
          <button onClick={trackOrder} disabled={!trackingId.trim()} className="w-full mt-4 rounded-lg bg-[#C86D3B] hover:bg-[#DE7E49] text-[#1A0E08] font-bold py-3 disabled:opacity-40">Track with BhashaConnect AI</button>
        </div>
      </div>}

      {/* Full AI support drawer */}
      {supportOpen && <div className="fixed inset-0 z-50 bg-black/70 flex justify-end" onClick={() => setSupportOpen(false)}>
        <section onClick={(e) => e.stopPropagation()} className="w-full max-w-xl h-full bg-[#1F1611] border-l border-[#5C3D2E] flex flex-col">
          <div className="p-4 border-b border-[#3D2B20] flex items-center justify-between bg-[#29190F]">
            <div><h2 className="font-bold">BhashaConnect AI Support</h2><p className="text-[10px] text-[#9FC4A9] mt-1">● Ready to assist · {language}</p></div>
            <div className="flex items-center gap-2"><select value={selectedOrderId} onChange={(e) => setSelectedOrderId(e.target.value)} className="max-w-36 bg-[#140E0A] border border-[#5C3D2E] rounded-lg p-2 text-[10px]">{orders.map((o) => <option key={o.order_id} value={o.order_id}>{o.order_id}</option>)}</select><button onClick={() => setSupportOpen(false)}><X/></button></div>
          </div>
          {activeOrder && <div className="m-3 rounded-xl border border-[#3D2B20] bg-[#140E0A] p-3 text-xs"><div className="flex justify-between"><b>{activeOrder.order_id} · {activeOrder.item}</b><span className="text-[#9FC4A9]">{activeOrder.status}</span></div><p className="text-[#BDA995] mt-1 flex gap-1"><MapPin size={12}/>{activeOrder.address}</p><p className="text-[#BDA995] mt-1 flex gap-1"><Clock3 size={12}/>ETA: {activeOrder.eta}</p></div>}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((m, i) => <div key={i} className={`max-w-[88%] rounded-2xl p-3 text-sm ${m.role === "user" ? "ml-auto bg-[#63351F] text-[#FFF2E7]" : "mr-auto bg-[#2B1D14] border border-[#493020] text-[#F5EBE0]"}`}>
              <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>
              {m.role === "assistant" && <button onClick={() => playAudio(m.audioBase64, m.text)} className="mt-2 text-[#E0A27A]"><Volume2 size={15}/></button>}
              {m.action && <div className="mt-2 pt-2 border-t border-[#5C3D2E] text-[10px] space-y-1"><p className="text-[#F0A16D] font-semibold">{m.action}</p>{m.dbMutated && <p className="text-[#9FC4A9] flex items-center gap-1"><CheckCircle2 size={12}/> Order data synced</p>}{m.telemetry && <p className="text-[#BDA995]">{m.telemetry.engine} · {m.telemetry.matched_order_id} · {m.telemetry.latency_ms}ms</p>}{m.reason && <p className="text-[#A99583]">{m.reason}</p>}</div>}
            </div>)}
            {loading && <div className="text-xs text-[#E0A27A] flex items-center gap-2"><Sparkles size={14} className="animate-pulse"/> BhashaConnect AI is working...</div>}
            <div ref={chatEndRef}/>
          </div>
          <div className="p-3 border-t border-[#3D2B20]">
            <div className="flex gap-2">
              <button onClick={toggleMic} title="Voice input" className={`rounded-xl border px-3 ${listening ? "border-red-500 text-red-400" : "border-[#5C3D2E] text-[#E0A27A]"}`}>{listening ? <MicOff size={18}/> : <Mic size={18}/>}</button>
              <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendMessage()} placeholder="Type in Hinglish, Hindi or English..." className="flex-1 min-w-0 rounded-xl bg-[#140E0A] border border-[#5C3D2E] px-3 py-3 text-sm outline-none focus:border-[#C86D3B]"/>
              <button onClick={() => sendMessage()} disabled={loading || !input.trim()} className="rounded-xl bg-[#C86D3B] hover:bg-[#DE7E49] text-[#1A0E08] px-4 disabled:opacity-40"><Send size={18}/></button>
            </div>
            <p className="text-[10px] text-[#8F7D6D] mt-2">Voice replies use the existing Polly audio response when available.</p>
          </div>
        </section>
      </div>}
    </main>
  );
}