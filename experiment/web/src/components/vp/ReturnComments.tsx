"use client";

/**
 * The reviewer's return comments on a job, newest first, with the valuer's
 * reply and whether the reviewer considers each one resolved.
 *
 * A record only: resolved or not is plain status text. Nothing here warns,
 * colours or blocks sign-off (the server never does either).
 */

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/design-system";
import { ApiError, apiFetch } from "@/lib/api";
import type { JobDetail, ReturnComment } from "@/lib/jobs";
import { formatDateTime } from "./format";

const secondary: React.CSSProperties = { fontSize: 13, color: "var(--text-secondary)" };

function CommentItem({ comment, jobId, canResolve }: { comment: ReturnComment; jobId: string; canResolve: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setResolved(resolved: boolean) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/jobs/${jobId}/return-comments/${comment.id}/resolve/`, {
        method: "POST",
        body: JSON.stringify({ resolved }),
      });
      await qc.invalidateQueries({ queryKey: ["jobs", jobId] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li style={{ display: "grid", gap: 8, padding: "12px 0", borderTop: "1px solid var(--border-divider)" }}>
      <div>
        <div style={{ fontSize: 15, whiteSpace: "pre-wrap" }}>{comment.text}</div>
        <div style={secondary}>
          {comment.by || "The reviewer"}, {formatDateTime(comment.at)}
        </div>
      </div>
      <div style={{ paddingLeft: 12, borderLeft: "2px solid var(--border-subtle)" }}>
        {comment.reply ? (
          <>
            <div style={{ fontSize: 15, whiteSpace: "pre-wrap" }}>{comment.reply}</div>
            <div style={secondary}>
              Reply from {comment.replied_by || "the valuer"}
              {comment.replied_at ? `, ${formatDateTime(comment.replied_at)}` : ""}
            </div>
          </>
        ) : (
          <div style={secondary}>No reply</div>
        )}
      </div>
      <div className="row" style={{ gap: 12, justifyContent: "space-between", flexWrap: "wrap" }}>
        <div style={secondary}>
          {comment.resolved
            ? `Resolved by ${comment.resolved_by || "the reviewer"}${comment.resolved_at ? `, ${formatDateTime(comment.resolved_at)}` : ""}`
            : "Not resolved"}
        </div>
        {canResolve && (
          <Button
            variant="outline"
            size="sm"
            style={{ minHeight: 44 }}
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={() => void setResolved(!comment.resolved)}
          >
            {busy ? "Saving…" : comment.resolved ? "Mark not resolved" : "Mark resolved"}
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" style={{ fontSize: 13, color: "var(--text-error)" }}>
          {error}
        </div>
      )}
    </li>
  );
}

export function ReturnComments({ job, jobId, title }: { job: JobDetail; jobId: string; title?: string }) {
  const comments = [...(job.return_comments ?? [])].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime() || b.id - a.id,
  );
  if (comments.length === 0) return null;
  const canResolve = Boolean(job.can_resolve_return_comments);
  return (
    <div>
      {title && <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{title}</div>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {comments.map((c) => (
          <CommentItem key={c.id} comment={c} jobId={jobId} canResolve={canResolve} />
        ))}
      </ul>
    </div>
  );
}
