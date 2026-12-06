"use client";

/**
 * The Market Value field on the Valuation tab, as a highlighted card: the
 * figure, how it reads in words and per sqft (from the server, so it matches
 * the PDF), and how it compares with the AVM. It sits where the plain field
 * was; no field moves.
 *
 * The AVM line follows the value as it is typed (`liveMv`); the threshold is
 * the server's (`avm.threshold_pct`), never a number held here.
 */

import type { CSSProperties } from "react";
import type { FieldDef } from "@/lib/fieldConfig";
import type { AvmCheck } from "@/lib/jobs";
import { FieldInput, formatWhole } from "./FieldInput";

type Props = {
  field: FieldDef;
  value: unknown;
  onChange: (value: unknown) => void;
  readOnly: boolean;
  invalid?: boolean;
  error?: string;
  /** The tab's calculated values (value in words, rate per sqft). */
  computed: Record<string, unknown>;
  /** The AVM check with `over_threshold` worked out from the typed value. */
  avm?: Partial<AvmCheck>;
  /** The Market Value as typed, commas stripped (NaN when empty). */
  liveMv: number;
  /** The control's id (the label's htmlFor) and the error's id. */
  id: string;
  errorId: string;
  /** Still to fill in: shows the Required chip like the other fields. */
  missing?: boolean;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? NaN : Number(String(v).replace(/,/g, "")));

export function ValuePanel({ field, value, onChange, readOnly, invalid, error, computed, avm, liveMv, id, errorId, missing }: Props) {
  const words = typeof computed.market_value_in_words === "string" ? computed.market_value_in_words : "";
  const rate = computed.market_value_rate_per_sqft;
  const hasRate = rate !== null && rate !== undefined && rate !== "";

  const big = { "--font-size-lg": "24px", "--control-height-input": "52px" } as CSSProperties;

  return (
    <div style={{ background: "var(--surface-accent)", borderRadius: 10, padding: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8, color: "var(--text-secondary)" }}>
        <label htmlFor={id}>Market Value (AED)</label>
        {field.required && (
          <>
            <span aria-hidden="true" style={{ color: "var(--text-accent)" }}> *</span>
            <span className="sr-only"> (required)</span>
          </>
        )}
        {missing && <span className="field-missing">Required</span>}
      </div>
      <div style={{ ...big, width: "100%" }}>
        <FieldInput
          field={field}
          value={value}
          onChange={onChange}
          options={[]}
          users={[]}
          readOnly={readOnly}
          invalid={invalid}
          id={id}
          required={field.required}
          describedBy={error ? errorId : undefined}
        />
      </div>
      {error && (
        <div id={errorId} style={{ fontSize: 13, color: "var(--text-error)", marginTop: 4 }}>
          {error}
        </div>
      )}
      <div style={{ display: "grid", gap: 4, marginTop: 10, fontSize: 14 }}>
        <div>
          <span style={{ color: "var(--text-muted)" }}>In words: </span>
          {words || "—"}
        </div>
        <div>
          <span style={{ color: "var(--text-muted)" }}>Rate: </span>
          {hasRate ? `AED ${formatWhole(rate)} / sqft` : "—"}
        </div>
        <AvmLine avm={avm} liveMv={liveMv} />
      </div>
    </div>
  );
}

function AvmLine({ avm, liveMv }: { avm?: Partial<AvmCheck>; liveMv: number }) {
  const muted = { color: "var(--text-muted)" };
  if (!avm || !avm.run_id) return <div role="status" style={muted}>No AVM run yet: run it on Evidence.</div>;
  if (avm.stale) return <div role="status" style={{ color: "var(--amber-600)" }}>The AVM is out of date: re-run it on Evidence.</div>;

  const suggested = num(avm.suggested_value);
  const lo = num(avm.low_value);
  const hi = num(avm.high_value);
  const dev = Number.isFinite(liveMv) && Number.isFinite(suggested) && suggested !== 0 ? ((liveMv - suggested) / suggested) * 100 : NaN;
  const over = Boolean(avm.over_threshold);
  const range = Number.isFinite(lo) && Number.isFinite(hi) ? ` (range ${formatWhole(lo)}–${formatWhole(hi)})` : "";
  const devText = Number.isFinite(dev)
    ? ` · your value is ${Math.abs(dev).toFixed(1)}% ${dev >= 0 ? "above" : "below"}`
    : "";

  return (
    <div
      role="status"
      aria-live="polite"
      style={
        over
          ? { color: "var(--amber-600)", background: "var(--amber-50)", border: "1px solid var(--amber-600)", borderRadius: 6, padding: "6px 10px", marginTop: 4 }
          : muted
      }
    >
      AVM suggests AED {formatWhole(suggested)}
      {range}
      {devText}
      {over && <> · Add the reason below (firm threshold {Number(avm.threshold_pct)}%)</>}
    </div>
  );
}
