"use client";

/**
 * The Review & Send tab. It shows only what matters at the job's point:
 *
 *   - Before review: send it to the peer reviewer.
 *   - In review: the report, with "Sign off" and "Return to valuer" for the
 *     assigned reviewer only. Their sign-off is the second signature and
 *     produces the final report.
 *   - Signed off: download it and send it to the bank (the admin who created
 *     the job).
 *
 * The buttons come from `job.available_actions` (TransitionBar), which the
 * server computes from the rules it enforces.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Button, Dialog, Icon, Input, Select, Textarea } from "@/design-system";
import { ApiError, apiFetch, apiUrl } from "@/lib/api";
import type { Delivery, JobDetail } from "@/lib/jobs";
import { aed, formatDateTime } from "./format";
import { ReadyToSign } from "./ReadyToSign";
import { ReturnComments } from "./ReturnComments";
import { TransitionBar } from "./TransitionBar";
import { Banner } from "./ui";

type Person = { id: number; name: string; email?: string; roles: string[] };

function personFor(job: JobDetail, role: string): Person | undefined {
  return ((job.assignees ?? []) as Person[]).find((p) => p.roles.includes(role));
}

const who = (p?: Person) => (p ? `${p.name}${p.email && p.email !== p.name ? ` (${p.email})` : ""}` : "");

function Heading({ title, sub }: { title: string; sub?: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div style={{ fontSize: 18 }}>{title}</div>
      {sub && <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>{sub}</div>}
    </div>
  );
}

/** How long the preview may take before we say it didn't load. */
const PREVIEW_TIMEOUT_MS = 20000;

function ReportFrame({ jobId }: { jobId: string }) {
  const src = apiUrl(`/api/jobs/${jobId}/report/preview/`);
  // Bumping the key remounts the iframe, which loads it again.
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (loaded) return;
    const timer = window.setTimeout(() => setTimedOut(true), PREVIEW_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [attempt, loaded]);

  function retry() {
    setLoaded(false);
    setTimedOut(false);
    setAttempt((a) => a + 1);
  }

  const fullScreen = (
    // Its own page in the app, with a Back button (a new window has no way back on the phone).
    <Link href={`/jobs/${jobId}/report`} style={{ textDecoration: "none" }}>
      <Button size="sm" variant="outline" icon={<Icon name="maximize-2" size={16} />}>
        Full screen
      </Button>
    </Link>
  );
  const height = "clamp(480px, 80vh, 1100px)";

  return (
    <div>
      <div className="row" style={{ justifyContent: "flex-end", marginBottom: 8 }}>
        {fullScreen}
      </div>
      {timedOut && !loaded && (
        <Banner
          tone="red"
          icon="circle-alert"
          right={
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" onClick={retry}>
                Retry
              </Button>
              {fullScreen}
            </div>
          }
        >
          The report preview didn&apos;t load.
        </Banner>
      )}
      <div style={{ position: "relative", height }}>
        {!loaded && <div className="skel" aria-busy="true" style={{ position: "absolute", inset: 0, borderRadius: 8 }} />}
        <iframe
          key={attempt}
          title="Report for review"
          src={src}
          onLoad={() => setLoaded(true)}
          style={{
            width: "100%",
            height: "100%",
            border: "1px solid var(--border-subtle)",
            borderRadius: 8,
            background: "#fff",
            opacity: loaded ? 1 : 0,
          }}
        />
      </div>
    </div>
  );
}

export function ReviewPanel({ job, jobId, onSend }: { job: JobDetail; jobId: string; onSend: () => void }) {
  const reviewer = personFor(job, "peer_reviewer");
  const canSignOff = (job.available_actions ?? []).some((a) => a.to === "issued" && job.status === "peer_review");

  // Signed off and issued: on to sending it.
  if (job.status === "issued") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Heading
          title="Signed off"
          sub={`${job.countersigned_by_name || reviewer?.name || "The peer reviewer"} signed it off. The final report is ready to send to the bank.`}
        />
        <div>
          <Button icon={<Icon name="send" size={16} />} onClick={onSend}>
            Go to Send to bank
          </Button>
        </div>
      </div>
    );
  }

  // Signed off; the final report is being produced (or needs another try).
  if (job.status === "approved_signed") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Heading
          title="Signed off"
          sub={
            job.issue_in_progress
              ? "The final report is being produced. The send-to-bank option appears here when it's ready."
              : "The final report hasn't been produced yet. An admin can try again below."
          }
        />
        <TransitionBar job={job} jobId={jobId} />
      </div>
    );
  }

  // With the reviewer.
  if (job.status === "peer_review") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        {canSignOff ? (
          <Heading
            title="Review and sign off"
            sub="Read the report below. Signing off is the second signature: the final PDF is produced and the job is locked. Or return it to the valuer with your comments."
          />
        ) : (
          <Heading
            title={`Waiting for ${reviewer?.name ?? "the peer reviewer"} to sign off`}
            sub={`Only ${who(reviewer) || "the assigned peer reviewer"} can sign it off or return it. The job can't be edited meanwhile.`}
          />
        )}
        <ReadyToSign job={job} jobId={jobId} />
        <TransitionBar job={job} jobId={jobId} />
        {canSignOff && <ReportFrame jobId={jobId} />}
      </div>
    );
  }

  // Still being worked on.
  return (
    <div style={{ display: "grid", gap: 18 }}>
      <Heading
        title="Send for review"
        sub={
          reviewer
            ? `${who(reviewer)} reviews it and signs it off. Once they do, you can download the report and send it to the bank here.`
            : "Assign a peer reviewer on the Check List first."
        }
      />
      {(job.return_comments ?? []).length > 0 && (
        <ReturnComments job={job} jobId={jobId} title="The reviewer's comments" />
      )}
      <TransitionBar job={job} jobId={jobId} />
    </div>
  );
}

/** The steps a job goes through before it can be sent, for the pre-issue progress line. */
const SEND_STEPS = [
  { key: "valuation", label: "Valuation" },
  { key: "review", label: "Review" },
  { key: "signed", label: "Signed off" },
  { key: "issued", label: "Issued" },
];

function sendStepIndex(status: string): number {
  if (status === "issued") return 3;
  if (status === "approved_signed") return 2;
  if (status === "peer_review") return 1;
  return 0;
}

function SendSteps({ status }: { status: string }) {
  const at = sendStepIndex(status);
  return (
    <ol aria-label="Progress to sending" className="row" style={{ gap: 8, listStyle: "none", padding: 0, margin: 0, flexWrap: "wrap" }}>
      {SEND_STEPS.map((s, i) => {
        const done = i < at;
        const current = i === at;
        return (
          <li key={s.key} className="row" aria-current={current ? "step" : undefined} style={{ gap: 8, fontSize: 14 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 10px",
                borderRadius: 999,
                border: "1px solid " + (current ? "var(--border-focus)" : "var(--border-default)"),
                background: done ? "var(--green-50)" : current ? "var(--surface-accent)" : "transparent",
                color: done || current ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              {done && <Icon name="check" size={14} />}
              {s.label}
            </span>
            {i < SEND_STEPS.length - 1 && (
              <span aria-hidden="true" style={{ color: "var(--text-muted)" }}>
                →
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The Send to bank stage: the issued report, and sending it. */
export function SendPanel({ job, jobId, onReview }: { job: JobDetail; jobId: string; onReview: () => void }) {
  if (job.status !== "issued") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Heading title="Send to bank" sub="This opens once the report is signed off." />
        <SendSteps status={job.status} />
        <div>
          <Button variant="outline" icon={<Icon name="chevron-left" size={16} />} onClick={onReview}>
            Go to Review
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div style={{ display: "grid", gap: 18 }}>
      <Heading title="Send to bank" sub="Download the signed-off report, or send it to the bank from here." />
      <AttachmentCard job={job} jobId={jobId} />
      <TransitionBar job={job} jobId={jobId} />
      <SendToBank job={job} jobId={jobId} />
    </div>
  );
}

/** The issued PDF that goes to the bank as the attachment. */
function AttachmentCard({ job, jobId }: { job: JobDetail; jobId: string }) {
  const report = job.issued_report;
  if (!report) return null;
  return (
    <div className="card row" style={{ padding: 16, gap: 14, justifyContent: "space-between", flexWrap: "wrap" }}>
      <div className="row" style={{ gap: 12 }}>
        <Icon name="file-text" size={24} color="var(--text-secondary)" />
        <div style={{ display: "grid", gap: 2 }}>
          <div style={{ fontSize: 15, wordBreak: "break-all" }}>{report.filename || "Valuation report.pdf"}</div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            {report.job_version !== undefined && <>Version {report.job_version} · </>}
            Issued {formatDateTime(report.issued_at)}
          </div>
        </div>
      </div>
      <a
        href={apiUrl(`/api/jobs/${jobId}/report/${report.id}/pdf/`)}
        target="_blank"
        rel="noopener noreferrer"
        style={{ textDecoration: "none" }}
      >
        <Button size="sm" variant="outline" icon={<Icon name="external-link" size={16} />}>
          Open PDF
        </Button>
      </a>
    </div>
  );
}

/** Format only: anything@anything.anything. No check of the domain (decided). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** How long to keep checking a queued delivery. */
const POLL_LIMIT_MS = 60000;
/** How long Send stays disabled after a successful request, against double sends. */
const SEND_COOLDOWN_MS = 10000;

type SendPayload = { email: string; cc: string[]; subject: string; body: string };

const DELIVERY_TONE: Record<Delivery["status"], { bg: string; fg: string }> = {
  queued: { bg: "var(--blue-50)", fg: "var(--blue-600)" },
  sent: { bg: "var(--green-50)", fg: "var(--green-600)" },
  failed: { bg: "var(--red-100)", fg: "var(--red-600)" },
};

function DeliveryChip({ d }: { d: Delivery }) {
  const tone = DELIVERY_TONE[d.status] ?? DELIVERY_TONE.queued;
  return (
    <span style={{ fontSize: 13, padding: "2px 8px", borderRadius: 999, background: tone.bg, color: tone.fg, whiteSpace: "nowrap" }}>
      {d.status_label}
    </span>
  );
}

/** Send the issued report to someone at the bank by email. */
function SendToBank({ job, jobId }: { job: JobDetail; jobId: string }) {
  const contacts = job.bank_contacts ?? [];
  const [choice, setChoice] = useState(contacts[0]?.email ?? "other");
  const [other, setOther] = useState("");
  const [cc, setCc] = useState<string[]>([]);
  const [ccDraft, setCcDraft] = useState("");
  const [ccError, setCcError] = useState<string | null>(null);
  // What the sender changed; until then the template's text shows.
  const [edited, setEdited] = useState<{ subject?: string; body?: string }>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooling, setCooling] = useState(false);
  // When the last send was requested, to stop polling after a minute.
  const [sentAt, setSentAt] = useState<number | null>(null);
  // What the last send asked for, so Retry sends exactly that again.
  const [lastPayload, setLastPayload] = useState<SendPayload | null>(null);

  const email = choice === "other" ? other.trim() : choice;
  const emailInvalid = choice === "other" && email !== "" && !EMAIL_RE.test(email);
  const name = contacts.find((c) => c.email === choice)?.name ?? "";

  // The bank's email template, written out for this job and recipient.
  const { data: drafted } = useQuery({
    queryKey: ["email-draft", jobId, name],
    queryFn: () =>
      apiFetch<{ template: string; subject: string; body: string }>(
        `/api/jobs/${jobId}/report/send/draft/?name=${encodeURIComponent(name)}`,
      ),
    enabled: Boolean(job.can_send_report),
  });
  const subject = edited.subject ?? drafted?.subject ?? "";
  const body = edited.body ?? drafted?.body ?? "";
  const setSubject = (v: string) => setEdited((e) => ({ ...e, subject: v }));
  const setBody = (v: string) => setEdited((e) => ({ ...e, body: v }));

  // The delivery log (newest first), checked every 2s while a send is queued, for up to a minute after it.
  const { data: deliveries = [], refetch } = useQuery({
    queryKey: ["deliveries", jobId],
    queryFn: () => apiFetch<Delivery[]>(`/api/jobs/${jobId}/report/send/`),
    initialData: job.deliveries ?? [],
    refetchInterval: (query) => {
      const queued = (query.state.data ?? []).some((d) => d.status === "queued");
      return queued && sentAt !== null && Date.now() - sentAt < POLL_LIMIT_MS ? 2000 : false;
    },
  });
  const latest = deliveries[0];

  useEffect(() => {
    if (!cooling) return;
    const timer = window.setTimeout(() => setCooling(false), SEND_COOLDOWN_MS);
    return () => window.clearTimeout(timer);
  }, [cooling]);

  /** Adds what's typed in the CC box as chips, if well formed. Returns false if any part isn't. */
  function addCc(raw: string = ccDraft): boolean {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const bad = parts.filter((p) => !EMAIL_RE.test(p));
    const good = parts.filter((p) => EMAIL_RE.test(p));
    if (good.length) {
      setCc((list) => {
        const next = [...list];
        for (const g of good) {
          if (!next.some((x) => x.toLowerCase() === g.toLowerCase())) next.push(g);
        }
        return next;
      });
    }
    if (bad.length) {
      setCcError(`Not a valid email address: ${bad.join(", ")}`);
      setCcDraft(bad.join(", "));
      return false;
    }
    setCcError(null);
    setCcDraft("");
    return true;
  }

  const marketValue = job.tabs?.valuation?.values?.market_value as string | number | null | undefined;
  const report = job.issued_report;
  const canSend =
    !busy && !cooling && Boolean(email) && !emailInvalid && !ccError && Boolean(subject.trim()) && Boolean(body.trim());

  function openConfirm() {
    // Whatever is still typed in the CC box goes too, if it is well formed.
    if (ccDraft.trim() && !addCc()) return;
    setError(null);
    setConfirming(true);
  }

  async function post(payload: SendPayload): Promise<boolean> {
    setBusy(true);
    setError(null);
    setLastPayload(payload);
    try {
      const delivery = await apiFetch<Delivery>(`/api/jobs/${jobId}/report/send/`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setSentAt(Date.now());
      // A send that failed straight away can be retried at once.
      if (delivery.status !== "failed") setCooling(true);
      await refetch();
      return true;
    } catch (err) {
      const errors = err instanceof ApiError ? (err.body?.errors as Record<string, string> | undefined) : undefined;
      setError(
        errors?.email ?? errors?.cc ?? (err instanceof ApiError ? err.message : "Couldn't reach the server. Try again."),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function confirmSend() {
    const ok = await post({ email, cc, subject, body });
    if (ok) setConfirming(false);
  }

  const label = { fontSize: 14, color: "var(--text-secondary)", marginBottom: 6, display: "block" } as const;
  const helper = { fontSize: 13, color: "var(--text-muted)", marginTop: 6 } as const;
  const fieldError = { fontSize: 13, color: "var(--text-error)", marginTop: 6 } as const;

  return (
    <div className="card" style={{ padding: 18, display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gap: 4 }}>
        <div style={{ fontSize: 16 }}>Send the report to {job.bank_name as string}</div>
        <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
          The issued PDF goes as an attachment, with the bank&apos;s email template below. Edits here apply to this send only.
        </div>
      </div>

      {job.can_send_report ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 14 }}>
            <div>
              <label htmlFor="send-to" style={label}>
                To
              </label>
              <Select
                id="send-to"
                value={choice}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setChoice(e.target.value)}
                options={[
                  ...contacts.map((c) => ({ value: c.email, label: c.name ? `${c.name} · ${c.email}` : c.email })),
                  { value: "other", label: "Someone else…" },
                ]}
              />
              {contacts.length === 0 && (
                <div style={helper}>This bank has no contacts with an email yet. Add them under Admin → Banks to pick from a list.</div>
              )}
            </div>
            {choice === "other" && (
              <div>
                <label htmlFor="send-to-other" style={label}>
                  Email address
                </label>
                <Input
                  id="send-to-other"
                  type="email"
                  value={other}
                  placeholder="name@bank.ae"
                  invalid={emailInvalid}
                  aria-invalid={emailInvalid || undefined}
                  aria-describedby={emailInvalid ? "send-to-other-error" : undefined}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOther(e.target.value)}
                />
                {emailInvalid && (
                  <div id="send-to-other-error" style={fieldError}>
                    Not a valid email address.
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="send-cc" style={label}>
              CC
            </label>
            {cc.length > 0 && (
              <ul aria-label="Copied" className="row" style={{ gap: 6, flexWrap: "wrap", listStyle: "none", padding: 0, margin: "0 0 8px" }}>
                {cc.map((addr) => (
                  <li
                    key={addr}
                    className="row"
                    style={{ gap: 0, paddingLeft: 12, borderRadius: 999, border: "1px solid var(--border-default)", fontSize: 14 }}
                  >
                    {addr}
                    <button
                      type="button"
                      aria-label={`Remove ${addr}`}
                      onClick={() => setCc((list) => list.filter((x) => x !== addr))}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        border: "none",
                        background: "none",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="x" size={16} color="var(--text-secondary)" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Input
              id="send-cc"
              type="email"
              value={ccDraft}
              placeholder="name@bank.ae"
              invalid={Boolean(ccError)}
              aria-invalid={Boolean(ccError) || undefined}
              aria-describedby={ccError ? "send-cc-error" : "send-cc-help"}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const v = e.target.value;
                setCcError(null);
                if (v.includes(",")) addCc(v);
                else setCcDraft(v);
              }}
              onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCc();
                }
              }}
              onBlur={() => addCc()}
            />
            {ccError ? (
              <div id="send-cc-error" role="alert" style={fieldError}>
                {ccError}
              </div>
            ) : (
              <div id="send-cc-help" style={helper}>
                Optional. Press Enter or type a comma after each address.
              </div>
            )}
          </div>

          <div>
            <label htmlFor="send-subject" style={label}>
              Subject
            </label>
            <Input id="send-subject" value={subject} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value)} />
            {drafted?.template && (
              <div style={helper}>From the &quot;{drafted.template}&quot; email template (Admin → Email templates).</div>
            )}
          </div>
          <div>
            <label htmlFor="send-body" style={label}>
              Email
            </label>
            <Textarea id="send-body" rows={8} value={body} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setBody(e.target.value)} />
          </div>

          {error && !confirming && <div style={{ fontSize: 13, color: "var(--text-error)" }}>{error}</div>}

          <div aria-live="polite">
            {latest && sentAt !== null && latest.status === "queued" && (
              <Banner tone="blue" icon="clock">
                Queued: sending to {latest.recipient_email}…
              </Banner>
            )}
            {latest && sentAt !== null && latest.status === "sent" && (
              <Banner tone="green" icon="check">
                Sent {formatDateTime(latest.sent_at ?? latest.requested_at)} to {latest.recipient_email}.
              </Banner>
            )}
            {latest && latest.status === "failed" && (
              <Banner
                tone="red"
                icon="circle-alert"
                right={
                  <Button size="sm" disabled={busy || cooling} onClick={() => void post(lastPayload ?? { email, cc, subject, body })}>
                    {busy ? "Sending…" : "Retry"}
                  </Button>
                }
              >
                Not sent: {latest.error || "the email could not be sent."}
              </Banner>
            )}
          </div>

          <div>
            <Button disabled={!canSend} icon={<Icon name="send" size={16} />} onClick={openConfirm}>
              Send report
            </Button>
          </div>

          <Dialog
            open={confirming}
            title={`Send the report to ${job.bank_name as string}?`}
            onClose={busy ? undefined : () => setConfirming(false)}
            actions={
              <>
                <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
                <Button disabled={busy} icon={<Icon name="send" size={16} />} onClick={() => void confirmSend()}>
                  {busy ? "Sending…" : "Send now"}
                </Button>
              </>
            }
          >
            <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 16px", margin: 0, fontSize: 15 }}>
              <dt style={{ color: "var(--text-secondary)" }}>To</dt>
              <dd style={{ margin: 0, wordBreak: "break-all" }}>{name ? `${name} · ${email}` : email}</dd>
              <dt style={{ color: "var(--text-secondary)" }}>CC</dt>
              <dd style={{ margin: 0, wordBreak: "break-all" }}>{cc.length ? cc.join(", ") : "None"}</dd>
              <dt style={{ color: "var(--text-secondary)" }}>Attachment</dt>
              <dd style={{ margin: 0, wordBreak: "break-all" }}>
                {report?.filename || "Valuation report.pdf"}
                {report?.job_version !== undefined && ` (version ${report.job_version})`}
              </dd>
              <dt style={{ color: "var(--text-secondary)" }}>Market Value</dt>
              <dd style={{ margin: 0 }}>{aed(marketValue)}</dd>
              <dt style={{ color: "var(--text-secondary)" }}>Subject</dt>
              <dd style={{ margin: 0 }}>{subject}</dd>
            </dl>
            {error && <div style={{ fontSize: 13, color: "var(--text-error)", marginTop: 14 }}>{error}</div>}
          </Dialog>
        </>
      ) : (
        <div style={{ fontSize: 14, color: "var(--text-muted)" }}>Only the admin who created this job can send it to the bank.</div>
      )}

      {deliveries.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border-divider)", paddingTop: 12 }}>
          <div style={{ fontSize: 14, color: "var(--text-secondary)", marginBottom: 8 }}>Sent so far</div>
          <ul style={{ display: "grid", gap: 10, listStyle: "none", padding: 0, margin: 0 }}>
            {deliveries.map((d) => (
              <li key={d.id} style={{ display: "grid", gap: 4, fontSize: 14 }}>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <DeliveryChip d={d} />
                  <span style={{ wordBreak: "break-all" }}>
                    To {d.recipient_name ? `${d.recipient_name} · ` : ""}
                    {d.recipient_email}
                    {d.cc && d.cc.length > 0 && <> · CC {d.cc.join(", ")}</>}
                  </span>
                </div>
                <div style={{ color: "var(--text-muted)" }}>
                  {d.subject ? `${d.subject} · ` : ""}
                  {d.report_version ? `v${d.report_version.job_version} · ` : ""}
                  {d.requested_by ? `${d.requested_by} · ` : ""}
                  {formatDateTime(d.requested_at)}
                </div>
                {d.status === "failed" && d.error && <div style={{ color: "var(--text-error)" }}>{d.error}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
