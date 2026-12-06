"use client";

/**
 * What the reviewer is about to sign, in one card: the value, how it sits
 * against the AVM, who signs, the comment history and open suggestions.
 *
 * Return comments are shown as history only: no count, colour or warning
 * (they never block sign-off).
 */

import { useState } from "react";
import { Icon } from "@/design-system";
import type { JobDetail } from "@/lib/jobs";
import { aed, formatDate } from "./format";
import { ReturnComments } from "./ReturnComments";

const DAY = 24 * 60 * 60 * 1000;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 180px) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
      <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>{label}</div>
      <div style={{ fontSize: 15, minWidth: 0 }}>{children}</div>
    </div>
  );
}

const muted: React.CSSProperties = { fontSize: 13, color: "var(--text-secondary)" };
const amber: React.CSSProperties = { fontSize: 13, color: "var(--amber-600)" };

export function ReadyToSign({ job, jobId }: { job: JobDetail; jobId: string }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  // Read once per mount: days to expiry don't need to tick while the card is open.
  const [now] = useState(() => Date.now());
  const valuation = job.tabs?.valuation;
  const values = valuation?.values ?? {};
  const computed = valuation?.computed ?? {};
  const marketValue = values.market_value as string | number | null | undefined;
  const words = computed.market_value_in_words as string | undefined;
  const rate = computed.market_value_rate_per_sqft as string | number | null | undefined;
  const reason = String(values.avm_deviation_reason ?? "").trim();

  const avm = job.avm_check;
  const signer = job.signatories?.[0];
  const second = job.signatories?.[1];
  const comments = job.return_comments ?? [];
  const openSuggestions = (job.suggestions ?? []).filter((s) => s.status === "open").length;

  const expiresIn = signer?.licence_expiry
    ? Math.ceil((new Date(signer.licence_expiry).getTime() - now) / DAY)
    : null;

  return (
    <section className="card" aria-labelledby="ready-to-sign-title" style={{ padding: 18, display: "grid", gap: 14 }}>
      <h3 id="ready-to-sign-title" style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
        Ready to sign
      </h3>

      <Row label="Market Value">
        <div style={{ fontWeight: 700 }}>{aed(marketValue)}</div>
        {words && <div style={muted}>{words}</div>}
        {rate !== null && rate !== undefined && rate !== "" && (
          <div style={muted}>{aed(rate)} per sqft</div>
        )}
      </Row>

      <Row label="AVM">
        {!avm || avm.run_id === null ? (
          <div style={amber}>No AVM run on the ticked comparables.</div>
        ) : (
          <>
            <div>
              Suggested {aed(avm.suggested_value)}
              {avm.deviation_pct !== null && (
                <span style={muted}>
                  {" "}
                  · Market Value is {Number(avm.deviation_pct) > 0 ? "+" : ""}
                  {avm.deviation_pct}% from it
                </span>
              )}
            </div>
            {avm.stale && (
              <div style={amber}>
                The AVM run is out of date{avm.stale_reasons.length > 0 ? `: ${avm.stale_reasons.join("; ")}` : "."}
              </div>
            )}
            {avm.over_threshold && (
              <blockquote
                style={{ margin: "8px 0 0", padding: "6px 12px", borderLeft: "3px solid var(--border-default)", fontSize: 14 }}
              >
                <div style={muted}>Reason for the deviation (over {avm.threshold_pct}%)</div>
                {reason || <span style={muted}>No reason recorded.</span>}
              </blockquote>
            )}
          </>
        )}
      </Row>

      <Row label="Signing valuer">
        {signer && signer.name ? (
          <>
            <div>{signer.name}</div>
            <div style={muted}>
              {signer.rera_no ? `RERA no. ${signer.rera_no}` : "No RERA no."}
              {signer.licence_expiry ? ` · licence expires ${formatDate(signer.licence_expiry)}` : ""}
            </div>
            {!signer.licence_valid ? (
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--red-600)" }}>Expired</div>
            ) : (
              expiresIn !== null &&
              expiresIn <= 30 && <div style={amber}>Expires in {expiresIn} {expiresIn === 1 ? "day" : "days"}</div>
            )}
          </>
        ) : (
          <div style={{ fontSize: 13, color: "var(--red-600)" }}>No signing valuer assigned.</div>
        )}
      </Row>

      <Row label="Second signature">
        <div>{second?.name || "Not assigned"}</div>
        <div style={muted}>
          {second?.signed ? `Signed ${formatDate(second.signed_at)}` : "Pending: signing off gives it"}
        </div>
      </Row>

      {comments.length > 0 && (
        <Row label="Return comments">
          <button
            type="button"
            aria-expanded={historyOpen}
            aria-controls="ready-to-sign-history"
            onClick={() => setHistoryOpen((o) => !o)}
            className="row"
            style={{
              gap: 6,
              minHeight: 44,
              padding: 0,
              border: "none",
              background: "none",
              cursor: "pointer",
              color: "var(--text-accent)",
              fontSize: 15,
            }}
          >
            <Icon name={historyOpen ? "chevron-down" : "chevron-right"} size={16} />
            Comment history
          </button>
          {historyOpen && (
            <div id="ready-to-sign-history">
              <ReturnComments job={job} jobId={jobId} />
            </div>
          )}
        </Row>
      )}

      {openSuggestions > 0 && (
        <Row label="Open suggestions">
          {openSuggestions} {openSuggestions === 1 ? "suggestion is" : "suggestions are"} waiting for the valuer
        </Row>
      )}
    </section>
  );
}
