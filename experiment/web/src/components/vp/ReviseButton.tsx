"use client";

/** Start the next version of an issued job, after a confirmation that says
 * what happens: the issued report stays on file as it is. */

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Dialog } from "@/design-system";
import { ApiError, apiFetch } from "@/lib/api";
import { Banner } from "./ui";
import { formatDate } from "./format";

export function ReviseButton({
  jobId,
  version,
  issuedAt,
  variant = "outline",
  size,
}: {
  jobId: string;
  version: number;
  issuedAt?: string | null;
  variant?: "outline" | "primary";
  size?: "sm";
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const trigger = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setError(null);
    window.setTimeout(() => trigger.current?.querySelector<HTMLButtonElement>("button")?.focus(), 0);
  };

  async function revise() {
    setBusy(true);
    setError(null);
    try {
      const revision = await apiFetch<{ id: number }>(`/api/jobs/${jobId}/revise/`, { method: "POST" });
      await qc.invalidateQueries({ queryKey: ["jobs"] });
      router.push(`/jobs/${revision.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <span ref={trigger} style={{ display: "inline-flex" }}>
        <Button variant={variant} size={size} onClick={() => setOpen(true)}>
          Create revision
        </Button>
      </span>
      {open && (
        <Dialog
          open
          title="Create a revision?"
          subtitle={`A new version (v${version + 1}) of this job is created for you to change. The issued report (v${version}${
            issuedAt ? `, issued ${formatDate(issuedAt)}` : ""
          }) stays exactly as it is, on file.`}
          onClose={close}
          width={460}
          actions={
            <>
              <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
              <Button disabled={busy} onClick={() => void revise()}>
                {busy ? "Creating…" : "Create revision"}
              </Button>
            </>
          }
        >
          {error && <Banner tone="red" icon="circle-alert">{error}</Banner>}
        </Dialog>
      )}
    </>
  );
}
