"use client";

/** What a Property Monitor / Bayut lookup returned, field by field: the value,
 * its source, and what happened to it on this form. */

export type FetchedRow = {
  key: string;
  label: string;
  value: string;
  source_label?: string;
  outcome: "filled" | "same" | "kept" | "missing" | "lead_only";
  entered?: string;
};

function result(row: FetchedRow): { text: string; color?: string } {
  switch (row.outcome) {
    case "filled": return { text: "Filled in", color: "var(--green-600)" };
    case "same": return { text: "Already entered" };
    case "kept": return { text: `Kept what you entered (${row.entered ?? ""})` };
    case "missing": return { text: "Not found" };
    case "lead_only": return { text: "Not on this form; enter it on the lead" };
  }
}

export function FetchedRecord({ rows, sources, message }: { rows: FetchedRow[]; sources: string[]; message: string | null }) {
  return (
    <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
      {sources.length > 0 && <div style={{ fontWeight: 600 }}>Fetched from {sources.join(" and ")}</div>}
      {rows.length > 0 && (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
              <th style={{ padding: "4px 8px 4px 0" }}>Field</th>
              <th style={{ padding: "4px 8px" }}>Value</th>
              <th style={{ padding: "4px 8px" }}>Source</th>
              <th style={{ padding: "4px 0 4px 8px" }}>Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const r = result(row);
              return (
                <tr key={row.key} style={{ borderTop: "1px solid var(--border-subtle)" }}>
                  <td style={{ padding: "4px 8px 4px 0" }}>{row.label}</td>
                  <td style={{ padding: "4px 8px" }}>{row.value || "-"}</td>
                  <td style={{ padding: "4px 8px" }}>{row.source_label ?? "-"}</td>
                  <td style={{ padding: "4px 0 4px 8px", color: r.color }}>{r.text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {message && <div style={{ color: "var(--text-muted)" }}>{message}</div>}
    </div>
  );
}
