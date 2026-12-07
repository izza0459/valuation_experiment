import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api";

export type JobListItem = {
  id: number;
  bayut_internal_reference_no: string;
  bank_reference_no: string;
  bank_name: string;
  property_label: string;
  /** Unit · Building · Sub-community · Community, for one-line cells. */
  location_line?: string;
  property_type: string;
  valuer_name: string;
  purpose: string;
  status: string;
  status_label: string;
  /** Dashboard status and sub-status: the stage, and the section being worked on. */
  progress?: { stage: string; stage_label: string; sub_status: string };
  version: number;
  is_locked: boolean;
  date_time_request_received: string | null;
  created_at: string;
  updated_at: string;
  /** When the inspection is booked for (Scheduling stage). */
  inspection_booked_at?: string | null;
  /** Peer reviewer changes still to accept (the valuer's badge). */
  reviewer_changes_to_accept?: number;
  /** When the job entered its current status (list API). */
  stage_entered_at?: string | null;
  /** Hidden from the lists and dashboard (a test lead); never deleted. */
  hidden?: boolean;
};

/** A call made to book the inspection (Scheduling stage). */
export type CallAttempt = {
  id: number;
  status: string;
  status_label: string;
  remark: string;
  booked_for: string | null;
  /** When to try the contact again (Answered – Not Scheduled, UTC). */
  call_back_at?: string | null;
  by: string;
  at: string;
};

/** One tab as the server sees it: see backend/apps/jobs/tabs.py. */
export type TabState = {
  values: Record<string, unknown>;
  /** Server-derived values (sqft, DMS, rate/sqft ...): shown, never sent. */
  computed: Record<string, unknown>;
  /** Over the tab's visible required fields; the server is authoritative. */
  completion: { pct: number; missing: string[] };
  /** Edit counter; a save names the version it is based on (first edit wins). */
  version: number;
  can_edit: boolean;
  read_only_reason: string;
  /** Why not: "forbidden" (another role's stage), "locked" or "frozen". */
  read_only_code?: string;
  /** Fields on an otherwise editable tab this user may not change. */
  read_only_fields: string[];
  /** The peer reviewer, during review: changes here are saved and the valuer is told. */
  can_suggest?: boolean;
};

/** A lifecycle move this user may make now (backend/apps/jobs/transitions.py). */
export type JobAction = {
  to: string;
  label: string;
  tone: "primary" | "outline";
  comments_required: boolean;
  /** False while something blocks it; `blockers` says what. */
  enabled: boolean;
  blockers: string[];
};

export type TransitionEntry = {
  id: number;
  from_status: string;
  to_status: string;
  to_label: string;
  label: string;
  who: string;
  comments: string;
  at: string;
};

/** The AVM state for the job version (apps/evidence/service.py avm_check). */
export type AvmCheck = {
  threshold_pct: string;
  run_id: number | null;
  suggested_value: string | null;
  low_value: string | null;
  high_value: string | null;
  ticked: number;
  stale: boolean;
  stale_reasons: string[];
  market_value: string | null;
  deviation_pct: string | null;
  over_threshold: boolean;
};

export type Signatory = {
  role: string;
  label: string;
  name: string;
  rera_no: string;
  rics_no: string;
  licence_expiry: string | null;
  licence_valid: boolean;
  signed: boolean;
  signed_at: string | null;
};

/** What the reviewer asked to change on a return, with the valuer's reply. */
export type ReturnComment = {
  id: number;
  text: string;
  by: string;
  at: string;
  reply: string;
  replied_by: string;
  replied_at: string | null;
  resolved: boolean;
  resolved_by: string;
  resolved_at: string | null;
};

export type JobDetail = JobListItem & {
  tabs: Record<string, TabState>;
  available_actions: JobAction[];
  /** The signed-off PDF once issued. */
  issued_report?: { id: number; issued_at: string; filename?: string; job_version?: number } | null;
  /** The newer version made from this issued job, if any. */
  revision?: { id: number; reference: string; version: number } | null;
  /** Issued, no revision yet, and this user is an admin. */
  can_revise?: boolean;
  /** The final report is being produced in the background; no moves until it ends. */
  issue_in_progress?: boolean;
  /** Why the last issue attempt failed, if it did. */
  issue_error?: string;
  /** Who gave the second signature, and when; null until they have. */
  countersigned_by_name?: string | null;
  countersigned_at?: string | null;
  bank_rules?: Record<string, unknown>;
  /** Issued, and this user is the admin who created the job (or a platform admin). */
  can_send_report?: boolean;
  /** The bank master's contacts with an email address. */
  bank_contacts?: { name: string; email: string }[];
  /** Where the issued report has been sent. */
  deliveries?: Delivery[];
  call_log?: CallAttempt[];
  /** Why the lead was lost, once it is (final). */
  lost?: { reason: string; note: string; stage: string; by: string; at: string } | null;
  can_mark_lost?: boolean;
  can_reassign?: boolean;
  /** Emirate › Community › Sub-community › Building › Unit. */
  location_path?: string[];
  /** What has been checked, shown as badges when done. */
  checks?: LeadCheck[];
  /** Thumbnail URL of the first photo. */
  cover_photo?: string | null;
  suggestions?: Suggestion[];
  can_decide_suggestions?: boolean;
  /** The conflict-of-interest check: earlier instructions that may conflict. */
  coi?: CoiCheck;
  avm_check?: AvmCheck;
  signatories?: Signatory[];
  return_comments?: ReturnComment[];
  can_resolve_return_comments?: boolean;
} & Record<string, unknown>;

export type LeadCheck = { key: string; label: string; ok: boolean };

/** A change the peer reviewer made during review ("changed": saved at once,
 * for information), or an earlier suggestion the valuer accepted or declined. */
export type Suggestion = {
  id: number;
  tab: string;
  field: string;
  label: string;
  old: unknown;
  new: unknown;
  /** The values as the screen shows them (option labels, Yes/No). */
  old_text: string;
  new_text: string;
  note: string;
  by: string;
  by_id: number | null;
  at: string;
  status: "changed" | "open" | "accepted" | "declined";
  /** The author is reviewing their own valuation (Peer reviewer override), so answers it too. */
  author_answers?: boolean;
  decided_by: string;
  decided_at: string | null;
  decline_reason: string;
};

export type CoiCheck = {
  matches: { id: number; ref: string; why: string; property: string; status: string; created_at: string }[];
  result: string;
  confirmed_by: string;
  confirmed_at: string | null;
};

export type Delivery = {
  id: number;
  recipient_name: string;
  recipient_email: string;
  message: string;
  status: "queued" | "sent" | "failed";
  status_label: string;
  requested_by: string;
  requested_at: string;
  sent_at: string | null;
  cc?: string[];
  subject?: string;
  error?: string;
  attachment_name?: string;
  report_version?: { id: number; job_version: number; issued_at: string };
};

/** DRF PageNumberPagination envelope. */
export type Paginated<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export type JobFilters = {
  view?: "all" | "open" | "mine" | "team" | "review" | "lost" | "hidden";
  status?: string;
  bank?: string;
  valuer?: string;
  type?: string;
  q?: string;
  /** Comma-separated job ids: the dashboard's stage or section card. */
  ids?: string;
  stage?: string;
  ordering?: string;
  page?: number;
  page_size?: number;
};

function toQueryString(filters: JobFilters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === "" || value === "all") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function useJobs(filters: JobFilters = {}) {
  return useQuery({
    queryKey: ["jobs", filters],
    queryFn: () => apiFetch<Paginated<JobListItem>>(`/api/jobs/${toQueryString(filters)}`),
    placeholderData: keepPreviousData,
  });
}

/** Admins: hide leads from the lists, counts and dashboard, or show them again. */
export function setJobsHidden(ids: number[], hidden: boolean) {
  return apiFetch<{ updated: number; hidden: boolean }>("/api/jobs/hide/", {
    method: "POST",
    body: JSON.stringify({ ids, hidden }),
  });
}

export type JobCounts = { views: Record<string, number> };

/** Per-view counts under the current filters (not the view or paging). */
export function useJobCounts(filters: JobFilters = {}) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { view, page, page_size, ordering, ...rest } = filters;
  return useQuery({
    queryKey: ["job-counts", rest],
    queryFn: () => apiFetch<JobCounts>(`/api/jobs/counts/${toQueryString(rest)}`),
    placeholderData: keepPreviousData,
  });
}

export type JobKpis = {
  in_progress: number;
  awaiting_peer_review: number;
  issued_this_week: number;
  avg_turnaround_hours: number | null;
};

export function useJobKpis() {
  return useQuery({
    queryKey: ["job-kpis"],
    queryFn: () => apiFetch<JobKpis>("/api/jobs/kpis/"),
  });
}

export function useTransitions(id: string) {
  return useQuery({
    queryKey: ["job-transitions", id],
    queryFn: () => apiFetch<TransitionEntry[]>(`/api/jobs/${id}/transitions/`),
    enabled: Boolean(id),
  });
}

export function useJob(id: string) {
  return useQuery({
    queryKey: ["jobs", id],
    queryFn: () => apiFetch<JobDetail>(`/api/jobs/${id}/`),
    enabled: Boolean(id),
    // While the report is being issued in the background, check back until it's done.
    refetchInterval: (query) => (query.state.data?.issue_in_progress ? 2000 : false),
  });
}

/**
 * Every tab's current values keyed by tab, plus `bank`. The server flattens
 * each tab (Check List and Instructions span Job and Property rows), so the
 * UI never has to know where a field is stored. `bank` isn't a tab:
 * conditional rules reference the bank master's rules (the ADIB service
 * charge) rather than matching a bank name.
 */
export function buildTabValues(job: JobDetail): Record<string, unknown> {
  const values: Record<string, unknown> = {
    bank: { name: job.bank_name, rules: job.bank_rules ?? {} },
    avm: job.avm_check ?? {},
  };
  for (const [key, tab] of Object.entries(job.tabs ?? {})) values[key] = tab.values;
  return values;
}

export const JOB_STATUS_LABELS: Record<string, string> = {
  instruction_received: "Instruction Received",
  setup: "Setup",
  scheduling: "Scheduling",
  inspection_scheduled: "Inspection Scheduled",
  inspected: "Inspected",
  valuation_in_progress: "Valuation In Progress",
  peer_review: "Peer Review",
  approved_signed: "Approved & Signed",
  issued: "Issued",
};
