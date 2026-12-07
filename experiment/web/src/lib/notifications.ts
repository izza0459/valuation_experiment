import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";

export type NoteKind = "assigned" | "review" | "returned" | "scheduled" | "inspected" | "reviewer_changed";

export type Note = {
  id: number;
  kind: NoteKind;
  needs_action: boolean;
  actor: string | null;
  comments: string;
  extra: { role?: string; booked_for?: string | null; rescheduled?: boolean; reopened?: boolean; fields?: string[] };
  job: { id: number; reference: string; property: string };
  created_at: string;
  read: boolean;
};

export type Inbox = {
  results: Note[];
  unread: number;
  action_unread: number;
  unread_by_kind: Record<NoteKind, number>;
};

export type InboxQuery = { show?: "all" | "unread" | "action"; kind?: NoteKind | ""; q?: string };

/** The filters the inbox and the bell offer, with each kind's colour and icon. */
export const KINDS: { key: NoteKind; label: string; icon: string; tone: string }[] = [
  { key: "assigned", label: "Assignments", icon: "user-plus", tone: "blue" },
  { key: "review", label: "Reviews", icon: "eye", tone: "purple" },
  { key: "returned", label: "Returned", icon: "undo-2", tone: "red" },
  { key: "scheduled", label: "Inspection booked", icon: "calendar-check", tone: "amber" },
  { key: "inspected", label: "Inspection done", icon: "circle-check", tone: "green" },
  { key: "reviewer_changed", label: "Reviewer changes", icon: "pencil", tone: "purple" },
];
export const KIND = Object.fromEntries(KINDS.map((k) => [k.key, k])) as Record<NoteKind, (typeof KINDS)[number]>;

const ROLE_NAMES: Record<string, string> = {
  admin: "admin",
  inspector: "inspector",
  valuer: "valuer",
  peer_reviewer: "peer reviewer",
};

const when = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "";

/** The sentence a notification reads as: [who, what] so the who can be bold. */
export function describe(n: Note): { who: string | null; what: string } {
  const role = ROLE_NAMES[n.extra.role ?? ""] ?? n.extra.role;
  switch (n.kind) {
    case "assigned":
      return n.actor ? { who: n.actor, what: `assigned a lead to you as ${role}` } : { who: null, what: `You were added as ${role} on a lead` };
    case "review":
      return { who: n.actor, what: "sent a lead to you for peer review" };
    case "returned":
      return n.extra.reopened
        ? { who: n.actor, what: "reopened a signed-off lead for changes" }
        : { who: n.actor, what: "returned a lead to you with comments" };
    case "scheduled": {
      const at = when(n.extra.booked_for);
      if (n.extra.rescheduled) return { who: null, what: at ? `Inspection moved to ${at}` : "Inspection moved" };
      return { who: null, what: at ? `Inspection booked for ${at}` : "Inspection booked" };
    }
    case "inspected":
      return { who: n.actor, what: n.actor ? "completed the inspection; it's ready for valuation" : "The inspection is done; it's ready for valuation" };
    case "reviewer_changed": {
      const fields = n.extra.fields ?? [];
      const list = fields.length > 3 ? `${fields.slice(0, 3).join(", ")} and ${fields.length - 3} more` : fields.join(", ");
      return { who: n.actor, what: `changed ${list || "fields"} during peer review (for your information)` };
    }
  }
}

export function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 6) return `${Math.round(mins / 60)} h ago`;
  return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function dayOf(iso: string): string {
  const d = new Date(iso);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (d >= start) return "Today";
  start.setDate(start.getDate() - 1);
  if (d >= start) return "Yesterday";
  return "Earlier";
}

function path(q: InboxQuery) {
  const p = new URLSearchParams();
  if (q.show && q.show !== "all") p.set("show", q.show);
  if (q.kind) p.set("kind", q.kind);
  if (q.q?.trim()) p.set("q", q.q.trim());
  const s = p.toString();
  return "/api/notifications/" + (s ? "?" + s : "");
}

/** Checked every 30 seconds and when the tab comes back into focus. */
export function useInbox(q: InboxQuery = {}, { poll = false }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: ["notifications", q],
    queryFn: () => apiFetch<Inbox>(path(q)),
    refetchInterval: poll ? 30_000 : false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { ids?: number[]; all?: boolean; job?: number }) =>
      apiFetch<{ marked: number }>("/api/notifications/read/", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
}
