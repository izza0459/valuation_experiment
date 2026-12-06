"use client";

/**
 * Lifecycle actions for the workspace header (design brief S3).
 *
 * The buttons are drawn from `job.available_actions`, which the server
 * computes from the same rules it enforces: only moves this user's role may
 * make appear, and a blocked one is disabled with the reason. Nothing here
 * decides who may do what.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, Icon, Textarea } from "@/design-system";
import { ApiError, apiFetch, apiUrl } from "@/lib/api";
import { useMe } from "@/lib/auth";
import type { JobAction, JobDetail } from "@/lib/jobs";
import { aed, formatDateTime } from "./format";
import { ReportActions } from "./ReportActions";
import { ReturnComments } from "./ReturnComments";
import { ReviseButton } from "./ReviseButton";
import { Banner } from "./ui";

type Failure = { message: string; blockers: string[] };

const EARLY_STEPS = new Set(["setup", "inspection_scheduled", "inspected", "valuation_in_progress"]);
/** From these, a move back to valuation is a return or reopen, which stays. */
const REVIEWING = new Set(["peer_review", "approved_signed"]);

/** The sections a return comment can be about; a chip inserts `[Section] `. */
const SECTIONS = ["Setup", "Inspection", "Preliminary Check", "Location & Description", "Valuation", "Evidence", "Report wording"];

const SIGN_OFF_LABEL = "Sign and lock report";

function describe(err: unknown): Failure {
  if (err instanceof ApiError) {
    const blockers = Array.isArray(err.body?.blockers) ? (err.body?.blockers as string[]) : [];
    const errors = err.body?.errors as Record<string, string> | undefined;
    return { message: errors?.comments ?? err.message, blockers };
  }
  return { message: "Couldn't reach the server. Try again.", blockers: [] };
}

function FailureBanner({ failure }: { failure: Failure }) {
  return (
    <Banner tone="red" icon="circle-alert">
      {failure.message}
      {failure.blockers.length > 0 && (
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          {failure.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
    </Banner>
  );
}

const labelStyle: React.CSSProperties = { display: "block", fontSize: 14, color: "var(--text-secondary)", marginBottom: 6 };

export function TransitionBar({ job, jobId }: { job: JobDetail; jobId: string }) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [pending, setPending] = useState<JobAction | null>(null);
  const [comments, setComments] = useState("");
  const [replying, setReplying] = useState<JobAction | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirming, setConfirming] = useState<JobAction | null>(null);
  // The button that opened a dialog: focus goes back to it when the dialog closes.
  const opener = useRef<HTMLElement | null>(null);
  // Wraps the return comment box (the design-system Textarea takes no ref).
  const commentWrap = useRef<HTMLDivElement | null>(null);

  // The stages before review move on by themselves as their tabs fill in, so
  // their manual steps ("Start setup" and the like) aren't offered here.
  const actions = (job.available_actions ?? []).filter((a) => !EARLY_STEPS.has(a.to) || REVIEWING.has(job.status));
  const blocked = actions.filter((a) => !a.enabled);
  // Comment-required moves (Return to valuer, Reopen) sit on the left.
  const leftActions = actions.filter((a) => a.comments_required);
  const rightActions = actions.filter((a) => !a.comments_required);
  const isSignOff = (action: JobAction) => action.to === "issued" && job.status === "peer_review";
  const labelOf = (action: JobAction) => (isSignOff(action) ? SIGN_OFF_LABEL : action.label);
  // The reviewer has the report on screen (ReviewPanel's iframe): no Preview button beside it.
  const reportOnScreen = job.status === "peer_review" && actions.some((a) => a.to === "issued");
  const unreplied = (job.return_comments ?? []).filter((c) => !c.reply);

  // Issuing finishes in the background (the job query polls meanwhile); when
  // it ends, refresh what it changed besides the job itself.
  const wasIssuing = useRef(Boolean(job.issue_in_progress));
  useEffect(() => {
    if (wasIssuing.current && !job.issue_in_progress) {
      void qc.invalidateQueries({ queryKey: ["jobs"] });
      void qc.invalidateQueries({ queryKey: ["job-kpis"] });
      void qc.invalidateQueries({ queryKey: ["job-activity", jobId] });
      void qc.invalidateQueries({ queryKey: ["job-transitions", jobId] });
    }
    wasIssuing.current = Boolean(job.issue_in_progress);
  }, [job.issue_in_progress, jobId, qc]);

  function refocus() {
    const el = opener.current;
    window.setTimeout(() => {
      if (el && el.isConnected) el.focus();
    }, 0);
  }

  /** Closes whichever dialog is open. Typed text stays until a move succeeds. */
  function closeDialogs() {
    setPending(null);
    setConfirming(null);
    setReplying(null);
    setFailure(null);
    refocus();
  }

  async function run(action: JobAction, text: string) {
    setBusy(true);
    setFailure(null);
    try {
      await apiFetch(`/api/jobs/${jobId}/transitions/`, {
        method: "POST",
        body: JSON.stringify({ from: job.status, to: action.to, comments: text }),
      });
      setPending(null);
      setConfirming(null);
      setReplying(null);
      setComments("");
      setReply("");
      refocus();
      // Status, which tabs are editable, the dashboard, and the history all move.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["jobs"] }),
        qc.invalidateQueries({ queryKey: ["job-kpis"] }),
        qc.invalidateQueries({ queryKey: ["job-activity", jobId] }),
        qc.invalidateQueries({ queryKey: ["job-transitions", jobId] }),
      ]);
    } catch (err) {
      setFailure(describe(err));
      if (err instanceof ApiError && err.status === 409) {
        // The job moved under us; show what it is now.
        qc.invalidateQueries({ queryKey: ["jobs", jobId] });
      }
    } finally {
      setBusy(false);
    }
  }

  function click(action: JobAction, event: React.MouseEvent<HTMLElement>) {
    setFailure(null);
    opener.current = event.currentTarget;
    if (action.comments_required) setPending(action);
    // Issuing can't be undone: it locks the job and stores the final PDF.
    else if (action.to === "issued") setConfirming(action);
    // Back to the reviewer: the valuer may answer the comments it was returned with.
    else if (action.to === "peer_review" && unreplied.length > 0) setReplying(action);
    else void run(action, "");
  }

  /** Puts `[Section] ` at the cursor in the return comment. */
  function insertSection(section: string) {
    const tag = `[${section}] `;
    const box = commentWrap.current?.querySelector("textarea") ?? null;
    const from = box?.selectionStart ?? comments.length;
    const to = box?.selectionEnd ?? comments.length;
    setComments(comments.slice(0, from) + tag + comments.slice(to));
    window.setTimeout(() => {
      if (!box) return;
      box.focus();
      box.setSelectionRange(from + tag.length, from + tag.length);
    }, 0);
  }

  function actionButton(action: JobAction, style?: React.CSSProperties) {
    return (
      <Button
        key={action.to}
        variant={action.comments_required ? "outline" : "primary"}
        size="sm"
        style={style}
        disabled={!action.enabled || busy}
        title={action.enabled ? undefined : action.blockers.join("\n")}
        onClick={(e: React.MouseEvent<HTMLElement>) => click(action, e)}
      >
        {labelOf(action)}
      </Button>
    );
  }

  const valuation = job.tabs?.valuation;
  const marketValue = valuation?.values?.market_value as string | number | null | undefined;
  const marketWords = valuation?.computed?.market_value_in_words as string | undefined;
  const signer = job.signatories?.[0];

  return (
    <>
      {failure && !pending && !confirming && !replying && (
        <div role="alert" style={{ marginTop: 12 }}>
          <FailureBanner failure={failure} />
        </div>
      )}

      {blocked.length > 0 && (
        <div
          role="status"
          style={{
            marginTop: 12,
            padding: "12px 16px",
            borderRadius: 10,
            background: "var(--amber-50)",
            border: "1px solid var(--amber-600)",
            display: "grid",
            gap: 10,
            fontSize: 14,
          }}
        >
          {blocked.map((a) => (
            <div key={a.to}>
              <div className="row" style={{ gap: 6, fontWeight: 700 }}>
                <Icon name="info" size={16} color="var(--amber-600)" />
                {labelOf(a)} is waiting on:
              </div>
              <ul style={{ margin: "4px 0 0", paddingLeft: 24 }}>
                {a.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div
        className="row"
        style={{
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: 10,
          marginTop: 12,
          paddingTop: 12,
          borderTop: "1px solid var(--border-divider)",
        }}
      >
        {leftActions.map((action, i) => actionButton(action, i === leftActions.length - 1 ? { marginRight: "auto" } : undefined))}

        {job.is_locked ? <IssuedActions job={job} jobId={jobId} /> : !reportOnScreen && <ReportActions jobId={jobId} />}

        {rightActions.map((action) => actionButton(action))}
      </div>

      <Dialog
        open={confirming !== null}
        title={job.status === "peer_review" ? "Sign and lock this report?" : "Issue this report?"}
        subtitle={
          job.status === "peer_review"
            ? undefined
            : "This produces the final PDF and locks the job. Changing anything afterwards means creating a new version."
        }
        onClose={closeDialogs}
        actions={
          <>
            <Button variant="outline" onClick={closeDialogs}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => confirming && run(confirming, "")}>
              {busy ? "Working…" : job.status === "peer_review" ? SIGN_OFF_LABEL : (confirming?.label ?? "Issue report")}
            </Button>
          </>
        }
      >
        {job.status === "peer_review" && (
          <div style={{ display: "grid", gap: 14 }}>
            <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: "8px 16px", fontSize: 15 }}>
              <dt style={{ color: "var(--text-secondary)" }}>Reference</dt>
              <dd style={{ margin: 0 }}>{job.bayut_internal_reference_no || "—"}</dd>
              <dt style={{ color: "var(--text-secondary)" }}>Market Value</dt>
              <dd style={{ margin: 0 }}>
                <div style={{ fontWeight: 700 }}>{aed(marketValue)}</div>
                {marketWords && <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{marketWords}</div>}
              </dd>
              <dt style={{ color: "var(--text-secondary)" }}>Second signature</dt>
              <dd style={{ margin: 0 }}>you ({me?.authenticated ? me.user.name : "…"})</dd>
              <dt style={{ color: "var(--text-secondary)" }}>Signing valuer</dt>
              <dd style={{ margin: 0 }}>{signer?.name || "Not assigned"}</dd>
            </dl>
            <div style={{ fontSize: 14, color: "var(--text-muted)" }}>
              Your sign-off is the report&apos;s second signature. The final PDF is produced and the job is locked; changing
              anything afterwards means creating a new version.
            </div>
          </div>
        )}
        {failure && (
          <div role="alert" style={{ marginTop: 12 }}>
            <FailureBanner failure={failure} />
          </div>
        )}
      </Dialog>

      <Dialog
        open={replying !== null}
        title="Send back for review"
        subtitle="The reviewer returned it with these comments."
        onClose={closeDialogs}
        actions={
          <>
            <Button variant="outline" onClick={closeDialogs}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => replying && run(replying, reply.trim())}>
              {busy ? "Sending…" : "Send for review"}
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 14 }}>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {unreplied.map((c) => (
              <li key={c.id} style={{ padding: "6px 12px", borderLeft: "2px solid var(--border-subtle)" }}>
                <div style={{ fontSize: 15, whiteSpace: "pre-wrap" }}>{c.text}</div>
                <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  {c.by || "The reviewer"}, {formatDateTime(c.at)}
                </div>
              </li>
            ))}
          </ul>
          <div>
            <label htmlFor="review-reply" style={labelStyle}>
              Your reply to the reviewer (optional)
            </label>
            <Textarea
              id="review-reply"
              rows={4}
              value={reply}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setReply(e.target.value)}
            />
          </div>
          {failure && (
            <div role="alert">
              <FailureBanner failure={failure} />
            </div>
          )}
        </div>
      </Dialog>

      <Dialog
        open={pending !== null}
        title={pending?.label ?? ""}
        subtitle="Say why. This is kept on the job and shown to the valuer."
        onClose={closeDialogs}
        actions={
          <>
            <Button variant="outline" onClick={closeDialogs}>
              Cancel
            </Button>
            <Button disabled={busy || !comments.trim()} onClick={() => pending && run(pending, comments)}>
              {pending?.label}
            </Button>
          </>
        }
      >
        <div className="row" role="group" aria-label="Add a section tag" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          {SECTIONS.map((section) => (
            <button
              key={section}
              type="button"
              onClick={() => insertSection(section)}
              style={{
                minHeight: 36,
                padding: "0 12px",
                borderRadius: 18,
                border: "1px solid var(--border-default)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              {section}
            </button>
          ))}
        </div>
        <label htmlFor="return-comment" style={labelStyle}>
          Comment
        </label>
        <div ref={commentWrap}>
          <Textarea
            id="return-comment"
            rows={4}
            autoFocus
            value={comments}
            invalid={Boolean(failure)}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setComments(e.target.value)}
          />
        </div>
        {failure && (
          <div role="alert" style={{ color: "var(--text-error)", fontSize: 13, marginTop: 6 }}>
            {failure.message}
          </div>
        )}
        {(job.return_comments ?? []).length > 0 && (
          <div style={{ marginTop: 18 }}>
            <ReturnComments job={job} jobId={jobId} title="Earlier comments" />
          </div>
        )}
      </Dialog>
    </>
  );
}

/** What an issued job offers instead of drafts: its signed-off PDF, and a way
 * to start the next version. */
function IssuedActions({ job, jobId }: { job: JobDetail; jobId: string }) {
  return (
    <>
      {job.issued_report && (
        <Button
          variant="primary"
          size="sm"
          icon={<Icon name="file-text" size={16} />}
          onClick={() => window.open(apiUrl(`/api/jobs/${jobId}/report/${job.issued_report!.id}/pdf/`), "_blank", "noopener")}
        >
          Issued report (PDF)
        </Button>
      )}
      {job.revision && (
        <Link href={`/jobs/${job.revision.id}`} style={{ fontSize: 13, color: "var(--text-accent)" }}>
          Revision v{job.revision.version} ({job.revision.reference})
        </Link>
      )}
      {job.can_revise && (
        <ReviseButton jobId={jobId} version={job.version} issuedAt={job.issued_report?.issued_at} variant="outline" size="sm" />
      )}
    </>
  );
}
