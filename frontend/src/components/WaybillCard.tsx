"use client";

import { MapPin } from "lucide-react";
import { Barcode } from "@/components/Barcode";
import { computeRtoRisk, extractCityFromAddress, type Order } from "@/lib/dispatch";

interface WaybillCardProps {
  order: Order;
  active: boolean;
  busy: boolean;
  fallbackCity: string;
  onSelect: (orderId: string) => void;
  onVerifyLandmark: (order: Order) => void;
}

export function WaybillCard({
  order,
  active,
  busy,
  fallbackCity,
  onSelect,
  onVerifyLandmark,
}: WaybillCardProps) {
  const risk = computeRtoRisk(order);
  const city = extractCityFromAddress(order.address, fallbackCity);
  const hasTicket = order.ticket_status && order.ticket_status !== "None";
  const ticketTone = order.ticket_status.toLowerCase().includes("high priority")
    ? "danger"
    : order.ticket_status.toLowerCase().includes("rto saved")
      ? "safe"
      : "";

  return (
    <article
      className={`waybill-card ${active ? "active" : ""}`}
      onClick={() => onSelect(order.order_id)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(order.order_id);
        }
      }}
      aria-pressed={active}
    >
      <div className="wb-top">
        <Barcode value={order.order_id} />
        <div className="wb-id-col">
          <span className="wb-carrier-label">BHASHACONNECT · {city.toUpperCase()}</span>
          <div className="wb-id-row">
            <span className={`wb-stamp ${risk.tone}`}>{risk.stamp}</span>
            <strong className="wb-order-id">{order.order_id}</strong>
          </div>
        </div>
      </div>

      <div className="wb-perforation" aria-hidden="true" />

      <div className="wb-body">
        <div className="wb-ship-row">
          <div className="wb-ship-info">
            <span className="wb-micro">Ship To</span>
            <div className="wb-customer">{order.customer_name}</div>
            <p className="wb-address">{order.address}</p>
          </div>
          <div className="wb-amount-box">
            <span className="wb-micro">COD / Value</span>
            <div className="wb-amount">{order.amount}</div>
          </div>
        </div>

        <div className="wb-item-line">
          <span>{order.item}</span>
          <span className="wb-eta">{order.eta}</span>
        </div>

        <div className="wb-risk-section">
          <div className="wb-risk-head">
            <span className={`wb-risk-label ${risk.tone}`}>
              RTO RISK · {risk.label} ({risk.score}%)
            </span>
            {risk.needsLandmark && (
              <button
                type="button"
                className={`wb-verify-btn ${risk.tone === "danger" ? "urgent" : ""}`}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onVerifyLandmark(order);
                }}
              >
                <MapPin size={11} />
                Verify Landmark
              </button>
            )}
          </div>
          <div className="wb-risk-track" aria-hidden="true">
            <div
              className={`wb-risk-fill ${risk.tone}`}
              style={{ width: `${risk.score}%` }}
            />
          </div>
        </div>

        {hasTicket && (
          <div className={`wb-ticket-note ${ticketTone}`}>{order.ticket_status}</div>
        )}
      </div>
    </article>
  );
}
