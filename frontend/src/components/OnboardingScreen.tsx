"use client";

import React, { useState } from "react";
import { ArrowRight } from "lucide-react";
import { QUICK_CITIES, type SavedProfile } from "@/lib/dispatch";

interface OnboardingScreenProps {
  saving: boolean;
  error: string | null;
  onSubmit: (profile: SavedProfile) => Promise<void>;
}

export function OnboardingScreen({
  saving,
  error,
  onSubmit,
}: OnboardingScreenProps) {
  const [name, setName] = useState("");
  const [city, setCity] = useState("");

  const trimmedName = name.trim();
  const trimmedCity = city.trim();
  const canSubmit = trimmedName.length > 0 && trimmedCity.length > 0 && !saving;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    void onSubmit({ name: trimmedName, city: trimmedCity });
  };

  return (
    <main className="onboarding">
      <div className="onboarding-grain" aria-hidden="true" />
      <div className="onboarding-grid" aria-hidden="true" />

      <div className="onboarding-frame">
        <form className="onboarding-card" onSubmit={handleSubmit} noValidate>
          <div className="onboarding-topbar">
            <span className="onboarding-brand">
              <span className="brand-seal" aria-hidden="true">BC</span>
              BhashaConnect
            </span>
            <span>Dispatch Desk</span>
          </div>

          <div className="onboarding-body">
            <p className="onboarding-kicker">Indian D2C Voice Operations</p>
            <h1 className="onboarding-title">
              Open your <em>dispatch</em> desk.
            </h1>
            <p className="onboarding-subtitle">
              Enter your name and city to provision an active courier waybill and
              connect directly to the Hinglish voice line.
            </p>

            <div className="field-group">
              <label className="field-label" htmlFor="onboarding-name">
                <span>Your Name</span>
                <span className="field-index">01</span>
              </label>
              <input
                id="onboarding-name"
                className="text-input"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Aditya"
                autoComplete="name"
                autoFocus
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="onboarding-city">
                <span>Your City / Location</span>
                <span className="field-index">02</span>
              </label>
              <input
                id="onboarding-city"
                className="text-input"
                type="text"
                value={city}
                onChange={(event) => setCity(event.target.value)}
                placeholder="Indore"
                autoComplete="address-level2"
                required
              />
            </div>

            <div className="city-pill-row" role="group" aria-label="Quick city selection">
              {QUICK_CITIES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`city-pill ${trimmedCity.toLowerCase() === preset.toLowerCase() ? "active" : ""}`}
                  onClick={() => setCity(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="onboarding-preview" aria-live="polite">
              <strong>
                {trimmedCity
                  ? `Main Market Square, ${trimmedCity}`
                  : "Main Market Square, <City>"}
              </strong>
              <span>boAt · ₹2,299</span>
            </div>

            {error && <p className="onboarding-error" role="alert">{error}</p>}

            <button
              type="submit"
              className="btn-primary-copper"
              disabled={!canSubmit}
            >
              <span>{saving ? "Provisioning waybill..." : "Save & Enter Console"}</span>
              {!saving && <ArrowRight size={16} />}
            </button>
          </div>

          <div className="onboarding-footer">
            <span>Saved locally</span>
            <span>DynamoDB · Polly · Nova Lite</span>
          </div>
        </form>
      </div>
    </main>
  );
}
