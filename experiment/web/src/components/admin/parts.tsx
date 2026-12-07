"use client";

import { useEffect, useState } from "react";
import { Button, Dialog } from "@/design-system";
import { Banner } from "@/components/vp/ui";

/** Modal form shell shared by the Admin panels: title, scrollable body, a
 * form-level error banner, Cancel and Save. Pass the form's `values`: closing
 * (Cancel, the X or Escape) after changing any of them asks before discarding. */
export function FormDialog({
  title,
  subtitle,
  open,
  busy,
  error,
  saveLabel = "Save",
  values,
  onClose,
  onSave,
  children,
}: {
  title: string;
  subtitle?: string;
  open: boolean;
  busy: boolean;
  error?: string;
  saveLabel?: string;
  values?: unknown;
  onClose: () => void;
  onSave: () => void;
  children: React.ReactNode;
}) {
  // What the form held when it opened, to tell whether anything changed.
  const [base, setBase] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const now = JSON.stringify(values ?? null);
  if (open && base === null) setBase(now);
  if (!open && base !== null) {
    setBase(null);
    setAsking(false);
  }
  const dirty = open && base !== null && base !== now;
  const close = () => (dirty ? setAsking(true) : onClose());

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (asking) setAsking(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <Dialog
        open={open}
        title={title}
        subtitle={subtitle}
        onClose={close}
        width={680}
        actions={
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={onSave}>
              {busy ? "Saving…" : saveLabel}
            </Button>
          </>
        }
      >
        <div style={{ maxHeight: "62vh", overflowY: "auto", padding: 2 }}>
          {error && (
            <Banner tone="red" icon="circle-alert">
              {error}
            </Banner>
          )}
          {children}
        </div>
      </Dialog>
      {/* After the form in the page, so it sits on top of it. */}
      <Dialog
        open={open && asking}
        title="Discard your changes?"
        subtitle="What you entered here hasn't been saved."
        width={420}
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="outline" onClick={() => setAsking(false)}>
              Keep editing
            </Button>
            <Button
              onClick={() => {
                setAsking(false);
                onClose();
              }}
            >
              Discard
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </>
  );
}

/** Decline for an access request: asks once in the same spot, then shows why
 * if it didn't go through. `decide` rejects when the request failed. */
export function DeclineButton({ name, decide, small = true }: { name: string; decide: () => Promise<unknown>; small?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function go() {
    setBusy(true);
    setFailed(false);
    try {
      await decide();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  if (!asking) {
    return (
      <Button size={small ? "sm" : undefined} variant="outline" aria-label={`Decline ${name}`} onClick={() => setAsking(true)}>
        Decline
      </Button>
    );
  }
  return (
    <span className="row wrap" style={{ gap: 6 }}>
      {failed && <span role="alert" style={{ fontSize: 13, color: "var(--text-error)" }}>Couldn&apos;t decline. Try again.</span>}
      <Button size={small ? "sm" : undefined} variant="danger" disabled={busy} onClick={() => void go()}>
        {busy ? "Declining…" : "Yes, decline"}
      </Button>
      <Button size={small ? "sm" : undefined} variant="outline" disabled={busy} onClick={() => setAsking(false)}>
        Keep waiting
      </Button>
    </span>
  );
}

/** Form fields in columns: two (or `cols`) wide, one column on a phone. */
export const Grid = ({ children, cols = 2 }: { children: React.ReactNode; cols?: number }) => (
  <div className="form-grid" style={{ display: "grid", gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`, gap: "16px 20px" }}>{children}</div>
);

export const Empty = ({ children }: { children: React.ReactNode }) => (
  <div style={{ textAlign: "center", padding: "36px 12px", color: "var(--text-muted)", fontSize: 15 }}>{children}</div>
);

export const muted: React.CSSProperties = { color: "var(--text-muted)", fontSize: 13 };
