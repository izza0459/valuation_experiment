"use client";

/**
 * Jobs list — design brief S1, reworked to the jobs redesign sample:
 * a "what needs me now" band, counts on every tab, one filter row with
 * one "Clear filters", sortable headers, row-click preview and real paging.
 * Filtering, sorting and paging are all server-side (/api/jobs/).
 */

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Avatar, Button, Icon } from "@/design-system";
import { LeadPreview } from "@/components/vp/LeadPreview";
import { Shell, StatusChip } from "@/components/vp/ui";
import { PipelineFunnel, type CardFilter } from "@/components/vp/PipelineFunnel";
import { formatDateTime } from "@/components/vp/format";
import { useMe } from "@/lib/auth";
import { useOptions } from "@/lib/options";
import { useJobCounts, useJobs, type JobFilters, type JobListItem } from "@/lib/jobs";

const PAGE_SIZE = 25;

type ViewKey = NonNullable<JobFilters["view"]>;

const VIEWS: { key: ViewKey; label: string; managers?: boolean; help?: string }[] = [
  { key: "all", label: "All" },
  { key: "mine", label: "My jobs" },
  // Managers: their own and everyone below them.
  { key: "team", label: "My team", managers: true },
  // "Awaiting review", as in the design: short enough for a phone.
  { key: "review", label: "Awaiting review", help: "Jobs waiting for your sign-off" },
  { key: "lost", label: "Lost", help: "Leads that won't go ahead" },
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
  // Per-view counts under the same filters (tabs and band).
  const { data: counts } = useJobCounts(filters);
  // The lead shown in the preview panel, if any.
  const [preview, setPreview] = useState<number | null>(null);
  const { data: me } = useMe();
  const { data: options } = useOptions();
  const canCreate = me?.authenticated ? Boolean(me.user.can_create_jobs ?? me.user.is_admin) : false;
  // "Age" and "In stage" are measured from when the page loaded.
  const [now] = useState(() => Date.now());

  const rows = page?.results ?? [];
  const isManager = me?.authenticated ? Boolean(me.user.is_manager) : false;
  const views = VIEWS.filter((v) => !v.managers || isManager);
  const view = filters.view ?? "all";
  const pageNo = filters.page ?? 1;
  const viewCount = (k: string) => counts?.views?.[k];
  // Any filter, view, sort change goes back to page 1.
  const set = (patch: Partial<JobFilters>) => setFilters((f) => ({ ...f, page: 1, ...patch }));
  const pickView = (k: ViewKey) => {
    setCard(null);
    set({ view: k });
  };
  const clearFilters = () => {
    setCard(null);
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

  // Tabs: roving tabIndex; Left/Right/Home/End move and select.
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onTabKey = (e: KeyboardEvent, i: number) => {
    let to = -1;
    if (e.key === "ArrowRight") to = (i + 1) % views.length;
    else if (e.key === "ArrowLeft") to = (i - 1 + views.length) % views.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = views.length - 1;
    if (to < 0) return;
    e.preventDefault();
    pickView(views[to].key);
    tabRefs.current[to]?.focus();
  };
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

  const reviewCount = viewCount("review") ?? 0;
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
      {/* What needs me now. */}
      <div className="jobs-band" role="group" aria-label="Quick views">
        {(reviewCount > 0 || view === "review") && (
          <button type="button" className="card jb-tile review" aria-pressed={view === "review" && !card}
            onClick={() => pickView("review")}>
            <span className="n num">{reviewCount}</span>
            <span className="l">Waiting for my review</span>
          </button>
        )}
        <button type="button" className="card jb-tile" aria-pressed={view === "open" && !card} onClick={() => pickView("open")}>
          <span className="n num">{viewCount("open") ?? "—"}</span>
          <span className="l">Open jobs</span>
        </button>
      </div>

      {/* Admins: the pipeline by stage (CRM feedback DB-01..03). */}
      {me?.authenticated && me.user.is_admin && <PipelineFunnel selected={card} onFilter={setCard} />}

      <div className="card jobs-list" style={{ padding: 0 }}>
        {/* The views and the new-instruction button. */}
        <div className="jobs-toolbar">
          <div className="jt-views" role="tablist" aria-label="Job views">
            {views.map((v, i) => {
              const on = view === v.key && !card;
              const n = viewCount(v.key);
              return (
                <button key={v.key} type="button" role="tab" aria-selected={on} tabIndex={on || (card && i === 0) ? 0 : -1}
                  ref={(el) => {
                    tabRefs.current[i] = el;
                  }}
                  className={"jt-view" + (on ? " on" : "")} onClick={() => pickView(v.key)} onKeyDown={(e) => onTabKey(e, i)}>
                  {v.label}
                  {n !== undefined && <span className={"jt-count" + (v.key === "review" && n ? " hot" : "")}>{n}</span>}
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
          <div className="jt-stages" role="group" aria-label="Stage">
            {STAGES.map((s) => (
              <button key={s.key} type="button" className={"jt-stage" + (filters.stage === s.key ? " on" : "")}
                aria-pressed={filters.stage === s.key}
                onClick={() => set({ stage: filters.stage === s.key ? undefined : s.key })}>
                {s.label}
              </button>
            ))}
          </div>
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

        {activeView?.help && !card && <div className="jt-help">{activeView.help}</div>}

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
                    {sortHead("ref", "Job ref")}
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
              <button type="button" className="jl-page" disabled={pageNo <= 1} onClick={() => setFilters((f) => ({ ...f, page: pageNo - 1 }))}>
                Previous
              </button>
              <button type="button" className="jl-page" disabled={!page.next} onClick={() => setFilters((f) => ({ ...f, page: pageNo + 1 }))}>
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
