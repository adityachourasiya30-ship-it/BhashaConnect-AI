"use client";

import React, { useEffect, useState } from "react";
import { Mic, MicOff, Volume2 } from "lucide-react";

const BAR_COUNT = 36;

// Sculpted acoustic envelope for natural studio-console look when idle
const IDLE_ENVELOPE: readonly number[] = [
  16, 18, 22, 18, 28, 36, 26, 20, 32, 46, 56, 38, 24, 42, 66, 78, 52, 34, 60,
  84, 68, 44, 28, 54, 72, 48, 30, 38, 52, 34, 24, 28, 20, 22, 18, 16,
];

interface VoiceWaveformProps {
  listening: boolean;
  isPlaying: boolean;
  loading: boolean;
  language: string;
  activeOrderId: string;
  onToggleMic: () => void;
}

export function VoiceWaveform({
  listening,
  isPlaying,
  loading,
  language,
  activeOrderId,
  onToggleMic,
}: VoiceWaveformProps) {
  const [liveLevels, setLiveLevels] = useState<number[] | null>(null);

  useEffect(() => {
    if (!listening) {
      return;
    }

    let frameId = 0;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let cancelled = false;

    const startAnalyser = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const Ctor =
          window.AudioContext ||
          (window as Window & { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctor) return;
        audioCtx = new Ctor();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        source.connect(analyser);

        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(data);
          const next = Array.from({ length: BAR_COUNT }, (_, idx) => {
            const binIndex = Math.floor((idx / BAR_COUNT) * (data.length * 0.72));
            const raw = data[binIndex] ?? 0;
            return Math.max(14, Math.min(100, Math.round((raw / 255) * 96 + 14)));
          });
          setLiveLevels(next);
          frameId = window.requestAnimationFrame(tick);
        };
        frameId = window.requestAnimationFrame(tick);
      } catch {
        // Fallback smoothly to animated envelope if mic stream is blocked
      }
    };

    void startAnalyser();

    return () => {
      cancelled = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      if (stream) stream.getTracks().forEach((track) => track.stop());
      if (audioCtx) void audioCtx.close();
      setLiveLevels(null);
    };
  }, [listening]);

  const modeClass = listening
    ? "listening"
    : isPlaying
      ? "playing"
      : loading
        ? "resolving"
        : "";

  const stateText = listening
    ? `Listening · ${language === "English" ? "en-IN" : "hi-IN"}`
    : isPlaying
      ? "Polly Kajal Neural"
      : loading
        ? "Nova Lite Resolving"
        : "Voice Channel Ready";

  const subText = listening
    ? "Speak Hinglish query now"
    : isPlaying
      ? `Audio playback · ${activeOrderId}`
      : loading
        ? "Scanning DynamoDB manifest"
        : `Standby · ${activeOrderId}`;

  return (
    <div className={`voice-channel ${modeClass}`}>
      <button
        type="button"
        className="channel-mic-btn"
        onClick={onToggleMic}
        aria-label={listening ? "Stop voice input" : "Start voice input"}
        title={listening ? "Stop listening" : "Speak query"}
      >
        {listening ? <MicOff size={18} /> : isPlaying ? <Volume2 size={18} /> : <Mic size={18} />}
      </button>

      <div
        className="waveform-track"
        role="img"
        aria-label={stateText}
      >
        {IDLE_ENVELOPE.map((baseHeight, index) => {
          const height =
            listening && liveLevels
              ? liveLevels[index]
              : listening
                ? Math.max(22, Math.min(96, baseHeight + ((index % 3) * 10 - 6)))
                : baseHeight;

          return (
            <span
              key={index}
              className="waveform-bar"
              style={
                {
                  height: `${height}%`,
                  "--i": index,
                } as React.CSSProperties
              }
            />
          );
        })}
      </div>

      <div className="channel-readout">
        <span className={`channel-state ${modeClass}`}>{stateText}</span>
        <span className="channel-sub">{subText}</span>
      </div>
    </div>
  );
}
