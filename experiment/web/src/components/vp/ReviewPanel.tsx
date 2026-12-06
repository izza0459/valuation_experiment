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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Icon, Input, Select, Textarea } from "@/design-system";
import { ApiError, apiFetch, apiUrl } from "@/lib/api";
import type { JobDetail } from "@/lib/jobs";
import { formatDateTime } from "./format";
import { ReadyToSign } from "./ReadyToSign";
import { ReturnComments } from "./ReturnComments";
import { TransitionBar } from "./TransitionBar";
import { Banner, Tip } from "./ui";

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

/** The Send to bank stage: the issued report, and sending it. */
export function SendPanel({ job, jobId }: { job: JobDetail; jobId: string }) {
  const reviewer = personFor(job, "peer_reviewer");
  if (job.status !== "issued") {
    return (
      <Heading
        title="Send to bank"
        sub={`This opens once ${reviewer?.name ?? "the peer reviewer"} has signed the report off.`}
      />
    );
  }
  return (
    <div style={{ display: "grid", gap: 18 }}>
      <Heading title="Send to bank" sub="Download the signed-off report, or send it to the bank from here." />
      <TransitionBar job={job} jobId={jobId} />
      <SendToBank job={job} jobId={jobId} />
    </div>
  );
}

/** Send the issued report to someone at the bank by email. */
function SendToBank({ job, jobId }: { job: JobDetail; jobId: string }) {
  const qc = useQueryClient();
  const contacts = job.bank_contacts ?? [];
  const [choice, setChoice] = useState(contacts[0]?.email ?? "other");
  const [other, setOther] = useState("");
  // What the sender changed; until then the template's text shows.
  const [edited, setEdited] = useState<{ subject?: string; body?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const email = choice === "other" ? other.trim() : choice;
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

  async function send() {
    setBusy(true);
    setError(null);
    setFailure(null);
    try {
      const delivery = await apiFetch<{ status: string; error: string }>(`/api/jobs/${jobId}/report/send/`, {
        method: "POST",
        body: JSON.stringify({ email, subject, body }),
      });
      if (delivery.status === "failed") {
        setSentTo(null);
        setFailure(delivery.error || "The email could not be sent.");
      } else {
        setSentTo(email);
        setFailure(null);
      }
      setOther("");
      await qc.invalidateQueries({ queryKey: ["jobs", jobId] });
    } catch (err) {
      const errors = err instanceof ApiError ? (err.body?.errors as Record<string, string> | undefined) : undefined;
      setError(errors?.email ?? (err instanceof ApiError ? err.message : "Couldn't reach the server. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ padding: 18, display: "grid", gap: 14 }}>
      <div className="row" style={{ gap: 8 }}>
        <div style={{ fontSize: 16 }}>Send the report to {job.bank_name as string}</div>
        <Tip text="The issued PDF goes as an attachment, with the bank's email template below. Edit it here for this send only." />
      </div>

      {job.can_send_report ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14 }}>
            <div>
              <div className="row" style={{ gap: 6, fontSize: 14, color: "var(--text-secondary)", marginBottom: 6 }}>
                Send to
                <Tip text={contacts.length === 0 ? "This bank has no contacts with an email yet. Add them under Admin → Banks to pick from a list." : undefined} />
              </div>
              <Select
                value={choice}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setChoice(e.target.value)}
                options={[
                  ...contacts.map((c) => ({ value: c.email, label: c.name ? `${c.name} · ${c.email}` : c.email })),
                  { value: "other", label: "Someone else…" },
                ]}
              />
            </div>
            {choice === "other" && (
              <div>
                <div style={{ fontSize: 14, color: "var(--text-secondary)", marginBottom: 6 }}>Email address</div>
                <Input
                  type="email"
                  value={other}
                  placeholder="name@bank.ae"
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOther(e.target.value)}
                />
              </div>
            )}
          </div>
          <div>
            <div className="row" style={{ gap: 6, fontSize: 14, color: "var(--text-secondary)", marginBottom: 6 }}>
              Subject
              <Tip text={drafted?.template ? `From the "${drafted.template}" email template (Admin → Email templates).` : undefined} />
            </div>
            <Input value={subject} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value)} />
          </div>
          <div>
            <div style={{ fontSize: 14, color: "var(--text-secondary)", marginBottom: 6 }}>Email</div>
            <Textarea rows={8} value={body} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setBody(e.target.value)} />
          </div>
          {error && <div style={{ fontSize: 13, color: "var(--text-error)" }}>{error}</div>}
          {failure && !error && <div style={{ fontSize: 13, color: "var(--text-error)" }}>Not sent: {failure}</div>}
          {sentTo && !error && !failure && (
            <Banner tone="green" icon="check">
              Report sent to {sentTo}.
            </Banner>
          )}
          <div>
            <Button disabled={busy || !email || !subject.trim() || !body.trim()} icon={<Icon name="send" size={16} />} onClick={() => void send()}>
              {busy ? "Sending…" : "Send report"}
            </Button>
          </div>
        </>
      ) : (
        <div style={{ fontSize: 14, color: "var(--text-muted)" }}>Only the admin who created this job can send it to the bank.</div>
      )}

      {(job.deliveries ?? []).length > 0 && (
        <div style={{ borderTop: "1px solid var(--border-divider)", paddingTop: 12 }}>
          <div style={{ fontSize: 14, color: "var(--text-secondary)", marginBottom: 8 }}>Sent so far</div>
          <div style={{ display: "grid", gap: 8 }}>
            {job.deliveries!.map((d) => (
              <div key={d.id} className="row" style={{ justifyContent: "space-between", fontSize: 14 }}>
                <span>
                  {d.recipient_name ? `${d.recipient_name} · ` : ""}
                  {d.recipient_email}
                </span>
                <span style={{ color: "var(--text-muted)" }}>
                  {d.status_label} · {formatDateTime(d.requested_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
