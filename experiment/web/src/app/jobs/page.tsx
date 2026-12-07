"use client";

/**
 * Jobs list — design brief S1, reworked to the jobs redesign sample:
 * one filter row with one "Clear filters", sortable headers, row-click
 * preview and real paging.
 * Filtering, sorting and paging are all server-side (/api/jobs/).
 */

import { useEffect, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Avatar, Button, Icon } from "@/design-system";
import { LeadPreview } from "@/components/vp/LeadPreview";
import { Shell, StatusChip } from "@/components/vp/ui";
import { PipelineFunnel, type CardFilter } from "@/components/vp/PipelineFunnel";
import { formatDateTime } from "@/components/vp/format";
import { useMe } from "@/lib/auth";
import { useOptions } from "@/lib/options";
import { useQueryClient } from "@tanstack/react-query";
import { setJobsHidden, useJobs, type JobFilters, type JobListItem } from "@/lib/jobs";

const PAGE_SIZE = 25;

type ViewKey = NonNullable<JobFilters["view"]>;

const VIEWS: { key: ViewKey; label: string; managers?: boolean; admins?: boolean }[] = [
  { key: "all", label: "All" },
  { key: "mine", label: "My jobs" },
  // Managers: their own and everyone below them.
  { key: "team", label: "My team", managers: true },
  // "Awaiting review", as in the design: short enough for a phone.
  { key: "review", label: "Awaiting review" },
  { key: "lost", label: "Lost" },
  // Admins: test leads hidden from every list, count and the dashboard.
  { key: "hidden", label: "Hidden", admins: true },
];

/** The list API's `stage` values (tabs.STAGE_FOR_STATUS). */
const STAGES = [
  { key: "setup", label: "Setup" },
  { key: "scheduling", label: "Scheduling" },
  { key: "inspection", label: "Inspection" },
  { key: "valuation", label: "Valuation" },
  { key: "review", label: "Review" },
  { key: "issued", label: "Issued" },
];

/** Sortable columns and their `ordering` key. */
type SortKey = "ref" | "stage" | "age" | "in_stage";

/** "3 d 4 h" since `from`; plain neutral text. */
function since(from: string | null | undefined, now: number): string {
  if (!from) return "—";
  const ms = now - new Date(from).getTime();
  if (!Number.isFinite(ms)) return "—";
  const hours = Math.max(0, Math.floor(ms / 3_600_000));
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  if (d > 0) return `${d} d ${h} h`;
  return h > 0 ? `${h} h` : "< 1 h";
}

const ageOf = (j: JobListItem, now: number) => since(j.date_time_request_received || j.created_at, now);
const inStageOf = (j: JobListItem, now: number) => since(j.stage_entered_at, now);

export default function JobsPage() {
  const [filters, setFilters] = useState<JobFilters>({ view: "all", page: 1 });
  // A pipeline card the admin clicked: the table shows that card's jobs.
  const [card, setCard] = useState<CardFilter>(null);
  // A count clicked on the Dashboard opens here as ?ids=…&label=….
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ids = params.get("ids");
    if (ids) {
      // Read once on arrival; the URL isn't known while the page prerenders.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCard({ label: params.get("label") || "Selected", ids: ids.split(",").map(Number).filter(Boolean) });
    }
  }, []);
  const query: JobFilters = { ...filters, page_size: PAGE_SIZE };
  const { data: page, isLoading, isError, refetch } = useJobs(
    card ? { ...query, view: "all", ids: card.ids.length ? card.ids.join(",") : "0" } : query,
  );
  // The lead shown in the preview panel, if any.
  const [preview, setPreview] = useState<number | null>(null);
  const { data: me } = useMe();
  const { data: options } = useOptions();
  const canCreate = me?.authenticated ? Boolean(me.user.can_create_jobs ?? me.user.is_admin) : false;
  // "Age" and "In stage" are measured from when the page loaded.
  const [now] = useState(() => Date.now());

  const rows = page?.results ?? [];
  const isManager = me?.authenticated ? Boolean(me.user.is_manager) : false;
  const isAdmin = me?.authenticated ? Boolean(me.user.is_admin) : false;
  const views = VIEWS.filter((v) => (!v.managers || isManager) && (!v.admins || isAdmin));
  const view = filters.view ?? "all";
  const pageNo = filters.page ?? 1;
  // Admins tick leads to hide (or, under Hidden, show again). The ticks
  // cover the rows on screen, so they clear whenever the rows change.
  const qc = useQueryClient();
  const [selected, setSelected] = useState<number[]>([]);
  const [hiding, setHiding] = useState(false);
  const [hideNote, setHideNote] = useState<{ ids: number[]; hidden: boolean } | null>(null);
  const [hideError, setHideError] = useState<string | null>(null);
  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const applyHidden = async (ids: number[], hidden: boolean) => {
    setHiding(true);
    setHideError(null);
    try {
      await setJobsHidden(ids, hidden);
      setSelected([]);
      setHideNote({ ids, hidden });
      await qc.invalidateQueries();
    } catch {
      setHideError(hidden ? "Couldn't hide the leads. Try again." : "Couldn't show the leads again. Try again.");
    } finally {
      setHiding(false);
    }
  };

  // Any filter, view, sort change goes back to page 1.
  const set = (patch: Partial<JobFilters>) => {
    setSelected([]);
    setFilters((f) => ({ ...f, page: 1, ...patch }));
  };
  const pickView = (k: ViewKey) => {
    setCard(null);
    setHideNote(null);
    set({ view: k });
  };
  const clearFilters = () => {
    setCard(null);
    setSelected([]);
    setFilters((f) => ({ view: "all", page: 1, ordering: f.ordering }));
  };
  const hasFilters = Boolean(view !== "all" || filters.stage || filters.bank || filters.valuer || filters.q || card);

  const banks = options?.bank ?? [];
  const allUsers = options?.users ?? [];
  const valuers = allUsers.some((u) => u.roles?.includes("valuer")) ? allUsers.filter((u) => u.roles?.includes("valuer")) : allUsers;
  const labelOf = (list: { value: string | number; label: string }[], v?: string) =>
    list.find((o) => String(o.value) === v)?.label ?? v;

  // Sort: asc, desc, then back to the server's default order.
  const sortKey = filters.ordering?.replace(/^-/, "") as SortKey | undefined;
  const sortDir = !filters.ordering ? null : filters.ordering.startsWith("-") ? "desc" : "asc";
  const cycleSort = (k: SortKey) => {
    if (sortKey !== k) set({ ordering: k });
    else if (sortDir === "asc") set({ ordering: `-${k}` });
    else set({ ordering: undefined });
  };
  const ariaSort = (k: SortKey) => (sortKey !== k ? "none" : sortDir === "asc" ? "ascending" : "descending");
  const sortHead = (k: SortKey, label: string) => (
    <th aria-sort={ariaSort(k)}>
      <button type="button" className="jl-sort" onClick={() => cycleSort(k)} title={`Sort by ${label.toLowerCase()}`}>
        {label}
        <span aria-hidden="true">{sortKey !== k ? "↕" : sortDir === "asc" ? "▲" : "▼"}</span>
      </button>
    </th>
  );

  const activeView = views.find((v) => v.key === view);

  // Paging.
  const count = page?.count ?? 0;
  const start = count ? (pageNo - 1) * PAGE_SIZE + 1 : 0;
  const end = count ? start + rows.length - 1 : 0;

  // Preview: previous / next stays within the current page.
  const step = (by: -1 | 1) => {
    const at = rows.findIndex((r) => r.id === preview);
    const next = rows[at + by];
    if (next) setPreview(next.id);
  };
  const onRowKey = (e: KeyboardEvent, id: number) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setPreview(id);
    }
  };

  const subStatus = (j: JobListItem) =>
    j.inspection_booked_at && j.progress?.stage === "inspection"
      ? `Booked ${formatDateTime(j.inspection_booked_at)}`
      : j.progress?.sub_status ?? "";

  // Every active filter, each removable.
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (view !== "all") chips.push({ key: "view", label: activeView?.label ?? view, clear: () => set({ view: "all" }) });
  if (card) chips.push({ key: "card", label: `${card.label}: ${card.ids.length}`, clear: () => setCard(null) });
  if (filters.stage)
    chips.push({ key: "stage", label: `Stage: ${STAGES.find((s) => s.key === filters.stage)?.label}`, clear: () => set({ stage: undefined }) });
  if (filters.bank) chips.push({ key: "bank", label: `Bank: ${labelOf(banks, filters.bank)}`, clear: () => set({ bank: undefined }) });
  if (filters.valuer)
    chips.push({ key: "valuer", label: `Valuer: ${labelOf(allUsers, filters.valuer)}`, clear: () => set({ valuer: undefined }) });
  if (filters.q) chips.push({ key: "q", label: `Search: “${filters.q}”`, clear: () => set({ q: undefined }) });

  return (
    <Shell>
      {/* Admins: the pipeline by stage (CRM feedback DB-01..03). */}
      {me?.authenticated && me.user.is_admin && <PipelineFunnel selected={card} onFilter={setCard} />}

      <div className="card jobs-list" style={{ padding: 0 }}>
        {/* The views and the new-instruction button. */}
        <div className="jobs-toolbar">
          <div className="jt-views" role="group" aria-label="Job views">
            {views.map((v) => {
              const on = view === v.key && !card;
              return (
                <button key={v.key} type="button" aria-pressed={on} className={"jt-view" + (on ? " on" : "")}
                  onClick={() => pickView(v.key)}>
                  {v.label}
                </button>
              );
            })}
          </div>
          {/* Ops (and admins) take instructions in; for everyone else the button isn't offered. */}
          {canCreate && (
            <Link href="/jobs/new" className="fab-link">
              <Button size="sm" icon={<Icon name="plus" size={16} />}>
                <span className="hide-app">New valuation instruction</span>
                <span className="show-app">New</span>
              </Button>
            </Link>
          )}
        </div>

        {/* Filters, for every role. */}
        <div className="jt-filters">
          <select className="jt-select" aria-label="Stage" value={filters.stage ?? ""}
            onChange={(e) => set({ stage: e.target.value || undefined })}>
            <option value="">All stages</option>
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
          <select className="jt-select" aria-label="Bank" value={filters.bank ?? ""} onChange={(e) => set({ bank: e.target.value || undefined })}>
            <option value="">All banks</option>
            {banks.map((b) => (
              <option key={b.value} value={String(b.value)}>{b.label}</option>
            ))}
          </select>
          <select className="jt-select" aria-label="Valuer" value={filters.valuer ?? ""}
            onChange={(e) => set({ valuer: e.target.value || undefined })}>
            <option value="">All valuers</option>
            {valuers.map((u) => (
              <option key={u.value} value={String(u.value)}>{u.label}</option>
            ))}
          </select>
          <div className="jt-search">
            <Icon name="search" size={16} color="var(--gray-500)" />
            <input
              type="search"
              placeholder="Search Bayut ref, bank ref, building…"
              value={filters.q ?? ""}
              onChange={(e) => set({ q: e.target.value || undefined })}
              aria-label="Search jobs"
            />
          </div>
        </div>

        {/* One place for every active filter, with one reset. */}
        {chips.length > 0 && (
          <div className="jt-chips">
            <span>Active filters</span>
            {chips.map((c) => (
              <span key={c.key} className="filter-chip">
                {c.label}
                <button type="button" aria-label={`Remove filter ${c.label}`} onClick={c.clear}>
                  <Icon name="x" size={14} />
                </button>
              </span>
            ))}
            <button type="button" className="jt-clear" onClick={clearFilters}>
              Clear filters
            </button>
          </div>
        )}

        {view === "hidden" && !card && (
          <div className="jt-note">Hidden leads don&apos;t show in any list, count or the dashboard. Nothing is deleted.</div>
        )}
        {isAdmin && (selected.length > 0 || hideNote || hideError) && (
          <div className="jt-bulk" role="status">
            {selected.length > 0 ? (
              <>
                <b>{selected.length} selected</b>
                <Button size="sm" variant={view === "hidden" ? "primary" : "outline"} disabled={hiding}
                  icon={<Icon name={view === "hidden" ? "eye" : "eye-off"} size={16} />}
                  onClick={() => applyHidden(selected, view !== "hidden")}>
                  {view === "hidden" ? "Show in lists again" : "Hide from lists"}
                </Button>
                <button type="button" className="jt-clear" onClick={() => setSelected([])}>Clear selection</button>
              </>
            ) : hideError ? (
              <span style={{ color: "var(--text-error)" }}>{hideError}</span>
            ) : hideNote ? (
              <>
                <span>
                  {hideNote.ids.length} {hideNote.ids.length === 1 ? "lead" : "leads"}{" "}
                  {hideNote.hidden ? "hidden. Find them under Hidden." : "back in the lists."}
                </span>
                <button type="button" className="jt-clear" disabled={hiding}
                  onClick={() => applyHidden(hideNote.ids, !hideNote.hidden)}>
                  Undo
                </button>
              </>
            ) : null}
          </div>
        )}

        {isLoading ? (
          <div style={{ padding: 24 }}>
            {[...Array(6)].map((_, i) => (
              <div key={i} className="skel" style={{ height: 44, marginBottom: 10 }} />
            ))}
          </div>
        ) : isError ? (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <div style={{ color: "var(--text-error)", fontSize: 15 }}>Couldn&apos;t load jobs.</div>
            <button type="button" className="jl-page" style={{ marginTop: 14 }} onClick={() => refetch()}>
              Retry
            </button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState filtered={hasFilters} onClear={clearFilters} canCreate={canCreate} />
        ) : (
          <>
            {/* Phones: one card per job. */}
            <div className="show-app job-cards">
              {rows.map((j) => (
                <Link key={j.id} href={`/jobs/${j.id}`} className="job-card">
                  <div className="row" style={{ justifyContent: "space-between", gap: 10 }}>
                    <b className="num" style={{ fontSize: 15 }}>
                      {j.bayut_internal_reference_no}
                      {j.reviewer_changes_to_accept ? (
                        <span className="changes-badge">{j.reviewer_changes_to_accept} to accept</span>
                      ) : null}
                    </b>
                    <StatusChip s={j.progress?.stage_label ?? j.status_label} />
                  </div>
                  <div className="one-line" style={{ fontSize: 14, color: "var(--text-secondary)" }} title={j.location_line || j.property_label}>
                    {j.location_line || j.property_label}
                  </div>
                  <div className="one-line" style={{ fontSize: 13, color: "var(--text-muted)" }}>
                    {[j.bank_name, j.bank_reference_no].filter(Boolean).join(" · ") || "—"}
                  </div>
                  <div className="row" style={{ justifyContent: "space-between", gap: 10, fontSize: 13, color: "var(--text-muted)" }}>
                    <span>{j.valuer_name || "Unassigned"}</span>
                    <span>
                      {ageOf(j, now)} · {inStageOf(j, now)} in stage
                    </span>
                  </div>
                </Link>
              ))}
            </div>

            <div className="hide-app jobs-table">
              <table>
                <thead>
                  <tr>
                    {isAdmin ? (
                      <th aria-sort={ariaSort("ref")}>
                        <span className="jl-refhead">
                          <input type="checkbox" className="jl-check" aria-label="Select every lead on this page"
                            checked={rows.length > 0 && rows.every((r) => selected.includes(r.id))}
                            onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />
                          <button type="button" className="jl-sort" onClick={() => cycleSort("ref")} title="Sort by job ref">
                            Job ref
                            <span aria-hidden="true">{sortKey !== "ref" ? "↕" : sortDir === "asc" ? "▲" : "▼"}</span>
                          </button>
                        </span>
                      </th>
                    ) : (
                      sortHead("ref", "Job ref")
                    )}
                    <th>Property</th>
                    <th>Bank ref</th>
                    {sortHead("stage", "Stage")}
                    {sortHead("age", "Age")}
                    {sortHead("in_stage", "In stage")}
                    <th>Valuer</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((j) => (
                    <tr key={j.id} tabIndex={0} aria-label={`Preview ${j.bayut_internal_reference_no}`}
                      className={preview === j.id ? "on" : undefined}
                      onClick={() => setPreview(j.id)} onKeyDown={(e) => onRowKey(e, j.id)}>
                      <td>
                        {isAdmin && (
                          <input type="checkbox" className="jl-check" aria-label={`Select ${j.bayut_internal_reference_no}`}
                            checked={selected.includes(j.id)} onChange={() => toggle(j.id)}
                            onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} />
                        )}
                        <Link href={`/jobs/${j.id}`} className="jl-ref num" onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}>
                          {j.bayut_internal_reference_no}
                        </Link>
                        {j.reviewer_changes_to_accept ? (
                          <span className="changes-badge" title="Peer reviewer changes for the valuer to accept">
                            {j.reviewer_changes_to_accept} to accept
                          </span>
                        ) : null}
                      </td>
                      <td title={j.location_line || j.property_label}>
                        <div className="one-line jl-prop">{j.location_line || j.property_label}</div>
                        <div className="one-line jl-sub">{j.bank_name}</div>
                      </td>
                      <td>
                        <span className="jl-mono num">{j.bank_reference_no || "—"}</span>
                      </td>
                      <td>
                        <div style={{ display: "grid", gap: 2, justifyItems: "start" }}>
                          <StatusChip s={j.progress?.stage_label ?? j.status_label} />
                          {subStatus(j) && <span className="one-line jl-sub">{subStatus(j)}</span>}
                        </div>
                      </td>
                      <td className="jl-muted num">{ageOf(j, now)}</td>
                      <td className="jl-muted num">{inStageOf(j, now)}</td>
                      <td>
                        {j.valuer_name ? (
                          <span className="row" style={{ gap: 8 }}>
                            <Avatar name={j.valuer_name} size={24} />
                            <span className="one-line" title={j.valuer_name}>{j.valuer_name}</span>
                          </span>
                        ) : (
                          <span className="jl-muted">Unassigned</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {page && count > 0 && (
          <div className="jl-foot">
            <span aria-live="polite">
              Showing <b>{start}</b>–<b>{end}</b> of <b>{count}</b>
            </span>
            <div className="jl-pager">
              <button type="button" className="jl-page" disabled={pageNo <= 1} onClick={() => { setSelected([]); setFilters((f) => ({ ...f, page: pageNo - 1 })); }}>
                Previous
              </button>
              <button type="button" className="jl-page" disabled={!page.next} onClick={() => { setSelected([]); setFilters((f) => ({ ...f, page: pageNo + 1 })); }}>
                Next
              </button>
            </div>
          </div>
        )}
      </div>
      {preview !== null && <LeadPreview jobId={preview} onClose={() => setPreview(null)} onStep={step} />}
    </Shell>
  );
}

function EmptyState({ filtered, onClear, canCreate }: { filtered: boolean; onClear: () => void; canCreate: boolean }) {
  if (filtered) {
    return (
      <div style={{ padding: "48px 24px", textAlign: "center", color: "var(--text-muted)" }}>
        <div style={{ fontSize: 16, color: "var(--text-primary)" }}>No jobs match these filters</div>
        <div style={{ margin: "6px 0 14px" }}>Try a different search, or clear the filters.</div>
        <button type="button" className="jl-page" onClick={onClear}>
          Clear filters
        </button>
      </div>
    );
  }
  return (
    <div style={{ padding: "72px 24px", textAlign: "center" }}>
      <div style={{ width: 56, height: 56, borderRadius: 28, background: "var(--surface-accent)", margin: "0 auto 16px", display: "grid", placeItems: "center" }}>
        <Icon name="briefcase" size={26} color="var(--text-accent)" />
      </div>
      <div style={{ fontSize: 20 }}>No valuation jobs yet</div>
      <div style={{ color: "var(--text-muted)", margin: "6px 0 18px" }}>
        Create a job from a bank instruction email to get started.
      </div>
      {canCreate && (
        <Link href="/jobs/new">
          <Button size="sm" icon={<Icon name="plus" size={16} />}>New valuation instruction</Button>
        </Link>
      )}
    </div>
  );
}
