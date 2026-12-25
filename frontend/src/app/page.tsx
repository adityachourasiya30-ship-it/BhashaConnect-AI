"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Check,
  Copy,
  Database,
  Keyboard,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Volume2,
  X,
} from "lucide-react";
import { OnboardingScreen } from "@/components/OnboardingScreen";
import { VoiceWaveform } from "@/components/VoiceWaveform";
import { WaybillCard } from "@/components/WaybillCard";
import {
  API_BASE,
  DTMF_OPTIONS,
  LANGUAGE_OPTIONS,
  QUICK_CITIES,
  STORAGE_KEY,
  buildScenarios,
  extractCityFromAddress,
  formatTimeNow,
  formatWhatsappDispatch,
  getCityLandmark,
  parseShortEngineName,
  type LanguageMode,
  type Message,
  type Order,
  type SavedProfile,
  type Telemetry,
} from "@/lib/dispatch";

interface SpeechRecognitionResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
  webkitAudioContext?: typeof AudioContext;
}

interface OrdersResponse {
  orders?: Order[];
  order?: Order;
  detail?: string;
}

interface ResolveResponse {
  reply: string;
  action: string;
  reason?: string;
  db_mutated?: boolean;
  telemetry?: Telemetry;
  audio_base64?: string | null;
  detail?: string;
}

interface ToastState {
  message: string;
  tone: "info" | "success" | "error";
}

// Tiny external store around localStorage so SSR/hydration stays clean with zero lint warnings.
const profileListeners = new Set<() => void>();

function subscribeProfile(listener: () => void): () => void {
  profileListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    profileListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function getProfileSnapshot(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function getServerProfileSnapshot(): undefined {
  return undefined;
}

function writeStoredProfile(profile: SavedProfile | null): void {
  try {
    if (profile) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors in private contexts.
  }
  profileListeners.forEach((listener) => listener());
}

function parseStoredProfile(raw: string | null | undefined): SavedProfile | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedProfile>;
    if (
      typeof parsed.name === "string" &&
      parsed.name.trim().length > 0 &&
      typeof parsed.city === "string" &&
      parsed.city.trim().length > 0
    ) {
      return { name: parsed.name.trim(), city: parsed.city.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function BhashaConnectConsole() {
  const rawProfile = useSyncExternalStore(
    subscribeProfile,
    getProfileSnapshot,
    getServerProfileSnapshot
  );
  const profile = useMemo(() => parseStoredProfile(rawProfile), [rawProfile]);

  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("ORD-102");
  const [language, setLanguage] = useState<LanguageMode>("Hinglish");
  const [input, setInput] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [onboardingBusy, setOnboardingBusy] = useState<boolean>(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [listening, setListening] = useState<boolean>(false);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const [showKeypad, setShowKeypad] = useState<boolean>(false);
  const [showNewWaybill, setShowNewWaybill] = useState<boolean>(false);
  const [showProfileEditor, setShowProfileEditor] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>("");
  const [editCity, setEditCity] = useState<string>("");
  const [copied, setCopied] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [newOrderForm, setNewOrderForm] = useState({
    customer_name: "",
    item: "",
    address: "",
    amount: "₹2,499",
    status: "Out for Delivery",
    eta: "Tomorrow by 6:00 PM",
  });
  const [messages, setMessages] = useState<Message[]>([]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const autoSelectedForProfileRef = useRef<string | null>(null);
  const greetedProfileRef = useRef<string | null>(null);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "info") => {
    setToast({ message, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3200);
  }, []);

  const fetchOrders = useCallback(async (): Promise<Order[]> => {
    try {
      const response = await fetch(`${API_BASE}/orders`);
      const data = (await response.json()) as OrdersResponse;
      if (Array.isArray(data.orders)) {
        setOrders(data.orders);
        return data.orders;
      }
      return [];
    } catch (error) {
      console.error("Failed to fetch orders:", error);
      return [];
    }
  }, []);

  // Load initial orders once when a saved profile exists; auto-select user's order ONCE.
  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const profileKey = `${profile.name.toLowerCase()}::${profile.city.toLowerCase()}`;

    const hydrateWorkspace = async () => {
      try {
        const response = await fetch(`${API_BASE}/orders`);
        const data = (await response.json()) as OrdersResponse;
        if (cancelled) return;
        const list = Array.isArray(data.orders) ? data.orders : [];
        setOrders(list);

        if (autoSelectedForProfileRef.current !== profileKey && list.length > 0) {
          const matching = [...list]
            .reverse()
            .find(
              (order) =>
                order.customer_name.trim().toLowerCase() ===
                profile.name.trim().toLowerCase()
            );
          const chosen = matching ?? list[list.length - 1];
          setSelectedOrderId(chosen.order_id);
          autoSelectedForProfileRef.current = profileKey;

          if (greetedProfileRef.current !== profileKey) {
            greetedProfileRef.current = profileKey;
            setMessages((current) =>
              current.length > 0
                ? current
                : [
                    {
                      id: makeId("msg"),
                      role: "assistant",
                      timestamp: formatTimeNow(),
                      orderId: chosen.order_id,
                      text: `Namaste ${profile.name}! ${profile.city} dispatch desk active hai. Waybill ${chosen.order_id} (${chosen.item}) load ho chuka hai—landmark update, NDR dispute, ya status poochiye.`,
                    },
                  ]
            );
          }
        }
      } catch (error) {
        console.error("Initial orders fetch failed:", error);
      }
    };

    void hydrateWorkspace();
    return () => {
      cancelled = true;
    };
  }, [profile]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (audioRef.current) audioRef.current.pause();
      recognitionRef.current?.stop();
    };
  }, []);

  const activeOrder = useMemo(
    () => orders.find((order) => order.order_id === selectedOrderId) ?? orders[0],
    [orders, selectedOrderId]
  );

  const activeCity = useMemo(() => {
    if (!profile) return "Indore";
    if (!activeOrder) return profile.city;
    return extractCityFromAddress(activeOrder.address, profile.city);
  }, [activeOrder, profile]);

  const scenarios = useMemo(
    () => buildScenarios(profile?.city ?? activeCity),
    [profile?.city, activeCity]
  );

  const whatsappPreview = useMemo(
    () => formatWhatsappDispatch(activeOrder),
    [activeOrder]
  );

  const playDtmfTone = useCallback((digit: string) => {
    if (typeof window === "undefined") return;
    try {
      const win = window as WindowWithSpeech;
      const Ctor = window.AudioContext ?? win.webkitAudioContext;
      if (!Ctor) return;
      const context = new Ctor();
      const match = DTMF_OPTIONS.find((item) => item.digit === digit);
      const [first, second] = match?.pair ?? [770, 1336];
      const oscA = context.createOscillator();
      const oscB = context.createOscillator();
      const gain = context.createGain();
      oscA.frequency.value = first;
      oscB.frequency.value = second;
      gain.gain.value = 0.065;
      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(context.destination);
      oscA.start();
      oscB.start();
      window.setTimeout(() => {
        oscA.stop();
        oscB.stop();
        void context.close();
      }, 155);
    } catch {
      // Browser blocked Web Audio; ignore gracefully.
    }
  }, []);

  const playAudio = useCallback(
    (
      messageId: string,
      base64Audio: string | null | undefined,
      fallbackText: string
    ) => {
      if (typeof window === "undefined") return;

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      if (base64Audio) {
        const audio = new Audio(`data:audio/mp3;base64,${base64Audio}`);
        audioRef.current = audio;
        setPlayingMessageId(messageId);
        audio.onended = () => {
          setPlayingMessageId((current) => (current === messageId ? null : current));
        };
        audio.onerror = () => {
          setPlayingMessageId((current) => (current === messageId ? null : current));
        };
        void audio.play().catch(() => {
          setPlayingMessageId((current) => (current === messageId ? null : current));
        });
        return;
      }

      if ("speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(fallbackText);
        utterance.lang = language === "English" ? "en-IN" : "hi-IN";
        utterance.onend = () => {
          setPlayingMessageId((current) => (current === messageId ? null : current));
        };
        utterance.onerror = () => {
          setPlayingMessageId((current) => (current === messageId ? null : current));
        };
        setPlayingMessageId(messageId);
        window.speechSynthesis.speak(utterance);
      }
    },
    [language]
  );

  const sendMessage = useCallback(
    async (customText?: string, customOrderId?: string, dtmfDigit?: string) => {
      const query = (customText ?? input).trim();
      const targetOrder = customOrderId ?? activeOrder?.order_id ?? selectedOrderId;
      if (!query || loading) return;

      if (dtmfDigit) playDtmfTone(dtmfDigit);

      const historyPayload = messages.slice(-4).map((turn) => ({
        role: turn.role,
        text: turn.text,
      }));

      const userTurn: Message = {
        id: makeId("usr"),
        role: "user",
        text: query,
        timestamp: formatTimeNow(),
        orderId: targetOrder,
        dtmfDigit,
      };

      setMessages((current) => [...current, userTurn]);
      setInput("");
      setLoading(true);

      try {
        const response = await fetch(`${API_BASE}/resolve`, {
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
        const data = (await response.json()) as ResolveResponse;
        if (!response.ok) {
          throw new Error(data.detail || "Resolution failed");
        }

        if (data.telemetry?.matched_order_id) {
          setSelectedOrderId(data.telemetry.matched_order_id);
        }

        const assistantId = makeId("ast");
        const assistantTurn: Message = {
          id: assistantId,
          role: "assistant",
          text: data.reply,
          timestamp: formatTimeNow(),
          orderId: data.telemetry?.matched_order_id ?? targetOrder,
          action: data.action,
          reason: data.reason,
          dbMutated: data.db_mutated,
          telemetry: data.telemetry,
          audioBase64: data.audio_base64,
        };

        setMessages((current) => [...current, assistantTurn]);
        playAudio(assistantId, data.audio_base64, data.reply);
        await fetchOrders();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Resolution request failed";
        setMessages((current) => [
          ...current,
          {
            id: makeId("err"),
            role: "assistant",
            timestamp: formatTimeNow(),
            orderId: targetOrder,
            text: `Connection issue: ${message}. Manifest se Reset Demo chala kar retry karein.`,
          },
        ]);
        showToast(message, "error");
      } finally {
        setLoading(false);
      }
    },
    [
      input,
      activeOrder?.order_id,
      selectedOrderId,
      loading,
      messages,
      language,
      playDtmfTone,
      playAudio,
      fetchOrders,
      showToast,
    ]
  );

  const toggleMic = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as WindowWithSpeech;
    const SpeechRecognition = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast("Voice input requires Chrome or Edge.", "error");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = language === "English" ? "en-IN" : "hi-IN";
    recognition.interimResults = false;
    recognition.onstart = () => setListening(true);
    recognition.onresult = (event) => {
      const firstResult = event.results[0];
      const transcript = firstResult?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setInput(transcript);
        void sendMessage(transcript);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      showToast("Could not capture audio. Check mic permission.", "error");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
  }, [listening, language, sendMessage, showToast]);

  const provisionPersonalizedOrder = useCallback(
    async (nextProfile: SavedProfile) => {
      const response = await fetch(`${API_BASE}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: nextProfile.name,
          address: `Main Market Square, ${nextProfile.city}`,
          item: "boAt Nirvana ANC Earbuds",
          amount: "₹2,299",
          status: "Out for Delivery",
          eta: "Tomorrow by 6:00 PM",
        }),
      });
      const data = (await response.json()) as OrdersResponse;
      if (!response.ok) {
        throw new Error(data.detail || "Failed to create personalized waybill");
      }
      const created = data.order;
      const profileKey = `${nextProfile.name.toLowerCase()}::${nextProfile.city.toLowerCase()}`;
      autoSelectedForProfileRef.current = profileKey;
      greetedProfileRef.current = profileKey;
      writeStoredProfile(nextProfile);

      if (created?.order_id) {
        setSelectedOrderId(created.order_id);
        setMessages([
          {
            id: makeId("greet"),
            role: "assistant",
            timestamp: formatTimeNow(),
            orderId: created.order_id,
            text: `Namaste ${nextProfile.name}! ${nextProfile.city} se welcome. Aapka boAt Nirvana ANC Earbuds order ${created.order_id} abhi Out for Delivery hai (Main Market Square, ${nextProfile.city}, ETA: Tomorrow by 6:00 PM). Landmark update karna ho ya status check karna ho, seedhe boliye.`,
          },
        ]);
      }

      await fetchOrders();
      return created;
    },
    [fetchOrders]
  );

  const handleOnboardingSubmit = async (nextProfile: SavedProfile) => {
    setOnboardingBusy(true);
    setOnboardingError(null);
    try {
      await provisionPersonalizedOrder(nextProfile);
      showToast(`Waybill created for ${nextProfile.name} (${nextProfile.city})`, "success");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not create your active order";
      // Still let the user into the console with their saved profile if backend is temporarily slow.
      writeStoredProfile(nextProfile);
      setOnboardingError(message);
      showToast(`Entered desk (${message})`, "error");
    } finally {
      setOnboardingBusy(false);
    }
  };

  const openProfileEditor = () => {
    if (!showProfileEditor && profile) {
      setEditName(profile.name);
      setEditCity(profile.city);
    }
    setShowProfileEditor((open) => !open);
  };

  const handleSaveEditedProfile = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = editName.trim();
    const city = editCity.trim();
    if (!name || !city) return;

    setLoading(true);
    try {
      await provisionPersonalizedOrder({ name, city });
      setShowProfileEditor(false);
      showToast(`Updated profile to ${name} · ${city}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to update profile";
      showToast(message, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleResetProfile = () => {
    autoSelectedForProfileRef.current = null;
    greetedProfileRef.current = null;
    writeStoredProfile(null);
    setShowProfileEditor(false);
    setMessages([]);
    setOrders([]);
  };

  const handleSeed = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/seed`, { method: "POST" });
      if (!response.ok) throw new Error("Failed to reset demo orders");
      const list = await fetchOrders();
      const target = list.find((item) => item.order_id === "ORD-102") ?? list[0];
      if (target) setSelectedOrderId(target.order_id);
      showToast("Demo manifest reset in DynamoDB", "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Could not reset demo",
        "error"
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCreateWaybill = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !newOrderForm.customer_name.trim() ||
      !newOrderForm.item.trim() ||
      !newOrderForm.address.trim()
    ) {
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newOrderForm),
      });
      const data = (await response.json()) as OrdersResponse;
      if (!response.ok) throw new Error(data.detail || "Failed to create waybill");
      await fetchOrders();
      if (data.order?.order_id) {
        setSelectedOrderId(data.order.order_id);
        setMessages((current) => [
          ...current,
          {
            id: makeId("wb"),
            role: "assistant",
            timestamp: formatTimeNow(),
            orderId: data.order?.order_id,
            text: `New waybill ${data.order?.order_id} DynamoDB mein save ho gaya: ${data.order?.customer_name} · ${data.order?.item} (${data.order?.amount}).`,
          },
        ]);
        showToast(`Created waybill ${data.order.order_id}`, "success");
      }
      setNewOrderForm({
        customer_name: "",
        item: "",
        address: "",
        amount: "₹2,499",
        status: "Out for Delivery",
        eta: "Tomorrow by 6:00 PM",
      });
      setShowNewWaybill(false);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Could not save waybill",
        "error"
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyLandmark = (order: Order) => {
    const city = extractCityFromAddress(order.address, profile?.city ?? "Indore");
    const landmark = getCityLandmark(city);
    void sendMessage(
      `Order ${order.order_id} ka delivery address update karke ${landmark} kar do.`,
      order.order_id
    );
  };

  const handleCopyWhatsapp = () => {
    if (!activeOrder) return;
    void navigator.clipboard.writeText(whatsappPreview).then(() => {
      setCopied(true);
      showToast("WhatsApp dispatch copied", "success");
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  // Avoid flashing onboarding before client localStorage snapshot resolves.
  if (profile === undefined) {
    return (
      <main className="boot-screen" aria-label="Loading dispatch desk">
        BhashaConnect · Loading Desk
      </main>
    );
  }

  if (profile === null) {
    return (
      <OnboardingScreen
        saving={onboardingBusy}
        error={onboardingError}
        onSubmit={handleOnboardingSubmit}
      />
    );
  }

  return (
    <main className="console-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <div className="topbar-monogram" aria-hidden="true">BC</div>
          <div className="topbar-titles">
            <strong>BhashaConnect</strong>
            <span>Voice Dispatch Desk</span>
          </div>
        </div>

        <div className="topbar-status" aria-live="polite">
          <span className={`status-dot ${loading ? "busy" : ""}`} />
          <strong>{loading ? "RESOLVING" : "AWS LIVE"}</strong>
          <span className="divider" aria-hidden="true" />
          <span>us-east-1 · DynamoDB</span>
        </div>

        <div className="profile-area">
          <button
            type="button"
            className="profile-pill"
            onClick={openProfileEditor}
            aria-expanded={showProfileEditor}
          >
            <span>{profile.name}</span>
            <span className="profile-pill-city">· {profile.city}</span>
            <span className="profile-pill-action">Edit</span>
          </button>

          {showProfileEditor && (
            <form className="profile-popover" onSubmit={handleSaveEditedProfile}>
              <div className="profile-popover-head">
                <span>Dispatcher Profile</span>
                <button
                  type="button"
                  className="icon-btn-bare"
                  onClick={() => setShowProfileEditor(false)}
                  aria-label="Close profile editor"
                >
                  <X size={14} />
                </button>
              </div>

              <label className="popover-field">
                Name
                <input
                  type="text"
                  value={editName}
                  onChange={(event) => setEditName(event.target.value)}
                  required
                />
              </label>

              <label className="popover-field">
                City / Location
                <input
                  type="text"
                  value={editCity}
                  onChange={(event) => setEditCity(event.target.value)}
                  required
                />
              </label>

              <div className="popover-pills">
                {QUICK_CITIES.map((city) => (
                  <button
                    key={city}
                    type="button"
                    className={editCity.trim().toLowerCase() === city.toLowerCase() ? "active" : ""}
                    onClick={() => setEditCity(city)}
                  >
                    {city}
                  </button>
                ))}
              </div>

              <div className="popover-actions">
                <button type="submit" className="popover-save" disabled={loading}>
                  {loading ? "Saving..." : "Update & Provision"}
                </button>
                <button
                  type="button"
                  className="popover-reset"
                  onClick={handleResetProfile}
                  title="Clear saved profile"
                >
                  <RotateCcw size={12} />
                  Reset
                </button>
              </div>
            </form>
          )}
        </div>
      </header>

      <section className="workspace">
        {/* ───────── Left Pane: Live Voice & Hinglish Dispatch Console ───────── */}
        <div className="voice-pane">
          <div className="caller-strip">
            <div className="caller-cell waybill">
              <span className="meta-label">Waybill</span>
              <strong>{activeOrder?.order_id ?? selectedOrderId}</strong>
            </div>
            <div className="caller-cell">
              <span className="meta-label">Customer</span>
              <strong>{activeOrder?.customer_name ?? profile.name}</strong>
            </div>
            <div className="caller-cell city-cell">
              <span className="meta-label">Location</span>
              <strong>{activeCity}</strong>
            </div>
            <div className="lang-switch">
              <div className="lang-track" role="tablist" aria-label="Language mode">
                {LANGUAGE_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="tab"
                    aria-selected={language === option}
                    className={`lang-btn ${language === option ? "active" : ""}`}
                    onClick={() => setLanguage(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <VoiceWaveform
            listening={listening}
            isPlaying={playingMessageId !== null}
            loading={loading}
            language={language}
            activeOrderId={activeOrder?.order_id ?? selectedOrderId}
            onToggleMic={toggleMic}
          />

          <div className="transcript-scroll" aria-live="polite">
            <div className="transcript-inner">
              {messages.map((message) => {
                const isReplaying = playingMessageId === message.id;
                const actionTone =
                  message.action === "ESCALATE_HUMAN" ||
                  message.telemetry?.priority === "HIGH"
                    ? "alert"
                    : message.dbMutated
                      ? "saved"
                      : "accent";

                return (
                  <article
                    key={message.id}
                    className={`transcript-entry ${message.role}`}
                  >
                    <div className="entry-gutter">
                      <span className="entry-speaker">
                        {message.role === "user" ? "Dispatcher" : "Desk · Kajal"}
                      </span>
                      <span className="entry-time">{message.timestamp}</span>
                      {message.orderId && (
                        <span className="entry-order-tag">{message.orderId}</span>
                      )}
                    </div>

                    <div className="entry-content">
                      <p className="entry-text">
                        {message.dtmfDigit && (
                          <span className="entry-dtmf-badge">
                            DTMF #{message.dtmfDigit}
                          </span>
                        )}
                        {message.text}
                      </p>

                      {(message.telemetry || message.role === "assistant") && (
                        <div className="entry-footer">
                          {message.telemetry && (
                            <div className="telemetry-strip">
                              <span className="tele-chip accent">
                                {parseShortEngineName(message.telemetry.engine)}
                              </span>
                              <span className="tele-chip">DynamoDB</span>
                              <span className="tele-chip">
                                {message.telemetry.latency_ms}ms
                              </span>
                              <span className="tele-chip">
                                {message.telemetry.detected_language}
                              </span>
                              {message.action && message.action !== "NONE" && (
                                <span className={`tele-chip ${actionTone}`}>
                                  {message.action}
                                </span>
                              )}
                              {message.dbMutated && (
                                <span className="tele-chip saved">DB SYNCED</span>
                              )}
                              {message.telemetry.ticket_id && (
                                <span className="tele-chip alert">
                                  {message.telemetry.ticket_id}
                                </span>
                              )}
                            </div>
                          )}

                          {message.role === "assistant" && (
                            <button
                              type="button"
                              className={`replay-btn ${isReplaying ? "active" : ""}`}
                              onClick={() =>
                                playAudio(message.id, message.audioBase64, message.text)
                              }
                            >
                              <Volume2 size={11} />
                              {isReplaying ? "Playing" : "Replay"}
                            </button>
                          )}
                        </div>
                      )}

                      {message.reason && (
                        <p className="entry-reason">Audit: {message.reason}</p>
                      )}
                    </div>
                  </article>
                );
              })}

              {loading && (
                <div className="resolving-row">
                  <span className="entry-time">{formatTimeNow()}</span>
                  <div className="resolving-label">
                    <span className="resolving-dot" />
                    Processing with Amazon Nova Lite &amp; DynamoDB
                  </div>
                </div>
              )}

              <div ref={transcriptEndRef} />
            </div>
          </div>

          <div className="controls-dock">
            <div className="dock-toolbar">
              <div className="scenario-strip">
                {scenarios.map((scenario) => (
                  <button
                    key={scenario.label}
                    type="button"
                    className="scenario-btn"
                    disabled={loading}
                    onClick={() => void sendMessage(scenario.text)}
                  >
                    <span className="scenario-idx">{scenario.index}</span>
                    {scenario.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`keypad-toggle-btn ${showKeypad ? "active" : ""}`}
                onClick={() => setShowKeypad((visible) => !visible)}
                aria-expanded={showKeypad}
              >
                <Keyboard size={13} />
                IVR Keypad
              </button>
            </div>

            {showKeypad && (
              <div className="dtmf-housing" role="group" aria-label="IVR DTMF Keypad">
                <div className="dtmf-housing-head">
                  <span>Dual-Tone Multi-Frequency Console</span>
                  <span>Target: {activeOrder?.order_id ?? selectedOrderId}</span>
                </div>
                <div className="dtmf-grid">
                  {DTMF_OPTIONS.map((option) => (
                    <button
                      key={option.digit}
                      type="button"
                      className="dtmf-key"
                      disabled={loading}
                      onClick={() =>
                        void sendMessage(
                          option.prompt,
                          activeOrder?.order_id ?? selectedOrderId,
                          option.digit
                        )
                      }
                    >
                      <span className="dtmf-digit">{option.digit}</span>
                      <span className="dtmf-meta">
                        <strong>{option.label}</strong>
                        <span>{option.freqLabel} Hz</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="composer-row">
              <button
                type="button"
                className={`composer-mic ${listening ? "active" : ""}`}
                onClick={toggleMic}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
              >
                {listening ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
              <input
                type="text"
                className="composer-input"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
                placeholder="Apna Hinglish, Hindi, ya English message likhein..."
                aria-label="Dispatch message"
              />
              <button
                type="button"
                className="composer-send"
                disabled={loading || input.trim().length === 0}
                onClick={() => void sendMessage()}
              >
                <Send size={14} />
                Resolve
              </button>
            </div>
          </div>
        </div>

        {/* ───────── Right Pane: Physical Waybill & DynamoDB Manifest ───────── */}
        <aside className="manifest-pane">
          <div className="manifest-head">
            <div className="manifest-head-titles">
              <span>Live DynamoDB Manifest</span>
              <strong>
                Courier Waybills
                <span className="manifest-count">{orders.length}</span>
              </strong>
            </div>

            <div className="manifest-actions">
              <button
                type="button"
                className="manifest-btn accent"
                onClick={() => setShowNewWaybill((visible) => !visible)}
                aria-expanded={showNewWaybill}
              >
                <Plus size={13} />
                New Waybill
              </button>
              <button
                type="button"
                className="manifest-btn"
                disabled={loading}
                onClick={() => void handleSeed()}
                title="Reset demo orders in DynamoDB"
              >
                <RefreshCw size={12} />
                Reset Demo
              </button>
            </div>
          </div>

          {showNewWaybill && (
            <form className="waybill-drawer" onSubmit={handleCreateWaybill}>
              <div className="drawer-head">
                <span>Create Dispatch Waybill</span>
                <button
                  type="button"
                  className="icon-btn-bare"
                  onClick={() => setShowNewWaybill(false)}
                  aria-label="Close new waybill drawer"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="drawer-grid">
                <input
                  type="text"
                  required
                  placeholder="Customer name"
                  value={newOrderForm.customer_name}
                  onChange={(event) =>
                    setNewOrderForm({
                      ...newOrderForm,
                      customer_name: event.target.value,
                    })
                  }
                />
                <input
                  type="text"
                  required
                  placeholder="Item description"
                  value={newOrderForm.item}
                  onChange={(event) =>
                    setNewOrderForm({ ...newOrderForm, item: event.target.value })
                  }
                />
                <input
                  type="text"
                  required
                  className="drawer-span-2"
                  placeholder="Delivery address with landmark"
                  value={newOrderForm.address}
                  onChange={(event) =>
                    setNewOrderForm({ ...newOrderForm, address: event.target.value })
                  }
                />
                <div className="drawer-submit-row">
                  <input
                    type="text"
                    placeholder="₹2,499"
                    value={newOrderForm.amount}
                    onChange={(event) =>
                      setNewOrderForm({ ...newOrderForm, amount: event.target.value })
                    }
                  />
                  <input
                    type="text"
                    placeholder="Tomorrow by 6:00 PM"
                    value={newOrderForm.eta}
                    onChange={(event) =>
                      setNewOrderForm({ ...newOrderForm, eta: event.target.value })
                    }
                  />
                  <button
                    type="submit"
                    className="drawer-submit-btn"
                    disabled={loading}
                  >
                    Create
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="waybill-list">
            {orders.map((order) => (
              <WaybillCard
                key={order.order_id}
                order={order}
                active={activeOrder?.order_id === order.order_id}
                busy={loading}
                fallbackCity={profile.city}
                onSelect={setSelectedOrderId}
                onVerifyLandmark={handleVerifyLandmark}
              />
            ))}

            {orders.length === 0 && (
              <button
                type="button"
                className="empty-manifest"
                onClick={() => void handleSeed()}
                disabled={loading}
              >
                <Database size={18} />
                <span>No active waybills found in DynamoDB.</span>
                <span>Click to seed demo manifest (ORD-101 to ORD-103)</span>
              </button>
            )}
          </div>

          <div className="whatsapp-dock">
            <div className="whatsapp-head">
              <div className="whatsapp-title">
                <span className="whatsapp-seal" aria-hidden="true">
                  <Check size={10} />
                </span>
                <span>Live Customer WhatsApp Dispatch</span>
              </div>
              <button
                type="button"
                className="whatsapp-copy-btn"
                onClick={handleCopyWhatsapp}
                disabled={!activeOrder}
              >
                {copied ? <Check size={11} /> : <Copy size={11} />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            <div className="whatsapp-slip">
              {activeOrder && (
                <div className="whatsapp-recipient">
                  TO: {activeOrder.customer_name} · {activeOrder.order_id} · {activeCity}
                </div>
              )}
              <p>{whatsappPreview}</p>
            </div>
          </div>
        </aside>
      </section>

      {toast && (
        <div className={`toast-banner ${toast.tone}`} role="status">
          {toast.message}
        </div>
      )}
    </main>
  );
}
