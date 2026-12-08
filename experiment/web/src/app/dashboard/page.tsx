"use client";

/**
 * Dashboard: how the jobs are doing. An admin sees every job, a manager
 * their own and their team's, anyone else their own (backend
 * apps/jobs/dashboard.overview). Every count opens its jobs in Jobs.
 *
 * It answers four questions: how much is open, where it is, who has it, and
 * how fast jobs are delivered.
 */

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Button, Icon, Select } from "@/design-system";
import { LeadsMap, STAGE_COLOURS, type Pin } from "@/components/vp/LeadsMap";
import { PageHead, Shell, Tip } from "@/components/vp/ui";
import { formatDate, formatDateTime } from "@/components/vp/format";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/auth";

type Count = { key: string; label: string; count: number; ids: number[] };
type Callback = {
  id: number;
  ref: string;
  property: string;
  call_back_at: string;
  late: boolean;
  contact_name: string;
  contact_number: string;
  status_label: string;
  remark: string;
};
type Overview = {
  scope: "all" | "team" | "mine";
  people: { id: number; name: string }[];
  from: string;
  to: string;
  tiles: {
    active: number;
    callbacks_due: number;
    new: number;
    issued: number;
    avg_turnaround_hours: number | null;
  };
  callbacks: Callback[];
  by_stage: Count[];
  by_community: Count[];
  by_bank: Count[];
  by_person: Count[];
  pins: Pin[];
  unmapped: number;
  misplaced: number[];
};

const RANGES = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "30d", label: "Last 30 days" },
];

const SCOPE_TIP = {
  all: "Every job on the platform.",
  team: "Your jobs and those of everyone who reports to you.",
  mine: "The jobs you hold a role on.",
};

const CALLBACKS_TIP = "Scheduling calls to make today or already late.";

/** The Jobs list showing just these jobs. */
const jobsLink = (label: string, ids: number[]) =>
  `/jobs?ids=${ids.join(",") || "0"}&label=${encodeURIComponent(label)}`;

/** Days once it is more than two of them; hours before that. */
function turnaround(hours: number | null): string {
  if (hours === null) return "—";
  return hours > 48 ? `${(hours / 24).toFixed(1)} days` : `${Math.round(hours)} h`;
}

export default function DashboardPage() {
  const { data: me } = useMe();
  const router = useRouter();
  const allowed = me?.authenticated ? Boolean(me.user.can_see_dashboard) : true;
  // Only admins and managers have a dashboard; everyone else works from Jobs.
  useEffect(() => {
    if (!allowed) router.replace("/jobs");
  }, [allowed, router]);
  const [range, setRange] = useState("30d");
  const [person, setPerson] = useState("");
  const [mapOpen, setMapOpen] = useState(true);
  // The period and person live in the URL, so a link shows what you were looking at.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Read once on load: the URL isn't available during the server render.
    const params = new URLSearchParams(window.location.search);
    const r = params.get("range");
    /* eslint-disable react-hooks/set-state-in-effect -- one-time read of the URL */
    if (r && RANGES.some((x) => x.value === r)) setRange(r);
    setPerson(params.get("person") ?? "");
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => {
    if (!ready) return;
    const params = new URLSearchParams();
    if (range !== "30d") params.set("range", range);
    if (person) params.set("person", person);
    const query = params.toString();
    window.history.replaceState(null, "", query ? `?${query}` : window.location.pathname);
  }, [ready, range, person]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["dashboard", range, person],
    queryFn: () =>
      apiFetch<Overview>(`/api/dashboard/?range=${range}${person ? `&person=${person}` : ""}`),
    enabled: ready && allowed,
  });
  const canCreate = me?.authenticated ? Boolean(me.user.can_create_jobs ?? me.user.is_admin) : false;

  return (
    <Shell>
      <PageHead
        title="Dashboard"
        sub={data ? `${formatDate(data.from)} – ${formatDate(data.to)}` : undefined}
        tip={data ? SCOPE_TIP[data.scope] : undefined}
      >
        {data && data.people.length > 0 && (
          <label className="dash-filter">
            <span>Person</span>
            <Select
              value={person}
              style={{ width: 200 }}
              options={[{ value: "", label: data.scope === "all" ? "Everyone" : "My team" }, ...data.people.map((p) => ({ value: String(p.id), label: p.name }))]}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPerson(e.target.value)}
            />
          </label>
        )}
        <label className="dash-filter">
          <span>Period</span>
          <Select
            value={range}
            style={{ width: 170 }}
            options={RANGES}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setRange(e.target.value)}
          />
        </label>
      </PageHead>

      {isLoading || !ready ? (
        // The same shape as the page, so nothing jumps when it loads.
        <div style={{ display: "grid", gap: 16 }} aria-busy="true">
          <div className="dash-tiles">
            {[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 82 }} />)}
          </div>
          <div className="skel" style={{ height: 240 }} />
          <div className="dash-cols">
            <div className="skel" style={{ height: 200 }} />
            <div className="skel" style={{ height: 200 }} />
          </div>
        </div>
      ) : isError || !data ? (
        <div className="card" role="alert" style={{ display: "grid", gap: 12, justifyItems: "start" }}>
          <div style={{ color: "var(--text-error)" }}>We couldn&apos;t load the dashboard.</div>
          <Button variant="outline" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : data.tiles.active === 0 && data.tiles.new === 0 && data.tiles.issued === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: "56px 24px" }}>
          <div style={{ fontSize: 17 }}>No jobs yet</div>
          <div style={{ color: "var(--text-muted)", fontSize: 14, margin: "6px 0 16px" }}>
            Jobs show up here once they&apos;re created from a bank or client request.
          </div>
          {canCreate && (
            <Link href="/jobs/new"><Button>New job</Button></Link>
          )}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 16 }}>
          <div className="dash-tiles">
            <Tile label="Call-backs due" value={data.tiles.callbacks_due} tip={CALLBACKS_TIP} caption={CALLBACKS_TIP}
              tone={data.tiles.callbacks_due > 0 ? "amber" : undefined} />
            <Tile label="Open jobs" value={data.tiles.active} tip="Jobs not yet issued, whatever the dates." tone="teal" />
            <Tile label="New" value={data.tiles.new} tip="Jobs created in the period." tone="blue" />
            <Tile label="Issued" value={data.tiles.issued} tip="Reports issued in the period." tone="green" />
            <Tile label="Turnaround" value={turnaround(data.tiles.avg_turnaround_hours)}
              tip="Average time from the request arriving to the report being issued, for reports issued in the period." />
          </div>

          {data.callbacks.length > 0 ? (
            <Card title="Call-backs due" tip={CALLBACKS_TIP}>
              <Callbacks items={data.callbacks} total={data.tiles.callbacks_due} />
            </Card>
          ) : data.tiles.callbacks_due === 0 && data.by_stage.some((c) => c.key === "scheduling" && c.count > 0) ? (
            <Card title="Call-backs due" tip={CALLBACKS_TIP}>
              <div style={{ fontSize: 14, color: "var(--text-muted)" }}>No call-backs due.</div>
            </Card>
          ) : null}

          <Card title="Where jobs are now" tip="Open jobs by stage today. Click a stage to see its jobs.">
            <Bars items={data.by_stage} colour={(c) => `var(--stage-${c.key})`} />
          </Card>

          <div className="dash-cols">
            <Card title="Who has them" tip="Open jobs per valuer.">
              <Bars items={data.by_person} limit={10} />
            </Card>
            <Card title="By bank" tip="Open jobs per bank or client.">
              <Bars items={data.by_bank} limit={10} />
            </Card>
          </div>

          <Card title="By community" tip="Open jobs per community.">
            <Bars items={data.by_community} limit={10} />
          </Card>

          <Card
            title="Where the open jobs are"
            tip="One dot per open job with coordinates, coloured by stage. Click a dot to open it."
            right={
              <span className="row" style={{ gap: 12, fontSize: 13, color: "var(--text-muted)" }}>
                {data.misplaced.length > 0 && (
                  <Link href={jobsLink("Coordinates to check", data.misplaced)} style={{ color: "var(--red-600)", fontWeight: 700 }}>
                    {data.misplaced.length} need coordinates checked
                  </Link>
                )}
                {data.unmapped > 0 && <span>{data.unmapped} without coordinates</span>}
                <button
                  type="button"
                  className="linkbtn row"
                  style={{ gap: 6 }}
                  aria-expanded={mapOpen}
                  onClick={() => setMapOpen((open) => !open)}
                >
                  <Icon name={mapOpen ? "chevron-up" : "chevron-down"} size={16} />
                  {mapOpen ? "Hide map" : "Show map"}
                </button>
              </span>
            }
          >
            {mapOpen && (
              <>
                <LeadsMap pins={data.pins} />
                <div className="row wrap" style={{ gap: 14, marginTop: 10, fontSize: 13, color: "var(--text-secondary)" }}>
                  {Object.entries(STAGE_COLOURS).map(([stage, colour]) => (
                    <span key={stage} className="row" style={{ gap: 6 }}>
                      <i style={{ width: 10, height: 10, borderRadius: 5, background: colour, display: "inline-block" }} />
                      {stage}
                    </span>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </Shell>
  );
}

const TONES = {
  teal: "var(--stage-valuation)",
  blue: "var(--stage-scheduling)",
  green: "var(--stage-send)",
  red: "var(--red-600)",
  amber: "var(--amber-600)",
};

function Tile({ label, value, tip, tone, caption }: {
  label: string;
  value: number | string;
  tip: string;
  tone?: keyof typeof TONES;
  caption?: string;
}) {
  const colour = tone ? TONES[tone] : undefined;
  return (
    <div className="card dash-tile" style={{ borderTop: `3px solid ${colour ?? "var(--border-default)"}` }}>
      <div className="row eyebrow" style={{ gap: 6 }}>
        {label}
        <Tip text={tip} size={13} />
      </div>
      <div className="num" style={{ fontSize: 28, fontWeight: 700, marginTop: 4, color: colour }}>
        {typeof value === "number" ? value.toLocaleString("en-AE") : value}
      </div>
      {caption && <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 2 }}>{caption}</div>}
    </div>
  );
}

function Card({ title, tip, right, children }: { title: string; tip: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="card" style={{ minWidth: 0 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 14, gap: 8 }}>
        <div className="row" style={{ gap: 6, fontSize: 16, fontWeight: 500 }}>
          {title}
          <Tip text={tip} />
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** One row per due call-back: who to call, when, and how the last call went. */
function Callbacks({ items, total }: { items: Callback[]; total: number }) {
  const oneLine: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
  return (
    <div style={{ display: "grid" }}>
      {items.map((c) => {
        const status = [c.status_label, c.remark].filter(Boolean).join(" · ");
        return (
          <div
            key={c.id}
            className="row wrap"
            style={{ minHeight: 44, gap: "4px 16px", padding: "8px 0", borderTop: "1px solid var(--border-default)", fontSize: 14 }}
          >
            <Link href={`/jobs/${c.id}`} style={{ fontWeight: 700, minWidth: 90 }}>{c.ref}</Link>
            <span style={{ ...oneLine, flex: "2 1 180px" }} title={c.property}>{c.property}</span>
            <span className="num" style={{ whiteSpace: "nowrap" }}>
              {formatDateTime(c.call_back_at)}
              {c.late && <b style={{ color: "var(--red-600)", marginLeft: 6 }}>Late</b>}
            </span>
            <span style={{ whiteSpace: "nowrap" }}>
              {c.contact_name || "No contact"}
              {c.contact_number && (
                <>
                  {" · "}
                  <a href={`tel:${c.contact_number.replace(/\s+/g, "")}`}>{c.contact_number}</a>
                </>
              )}
            </span>
            <span style={{ ...oneLine, flex: "1 1 160px", color: "var(--text-secondary)" }} title={status}>{status}</span>
          </div>
        );
      })}
      {total > items.length && (
        <div style={{ fontSize: 12.5, color: "var(--text-muted)", paddingTop: 8 }}>+ {total - items.length} more</div>
      )}
    </div>
  );
}

function Empty() {
  return <div style={{ fontSize: 14, color: "var(--text-muted)" }}>None right now.</div>;
}

function Bars({ items, limit, colour }: { items: Count[]; limit?: number; colour?: (c: Count) => string | undefined }) {
  if (!items.length) return <Empty />;
  const shown = limit ? items.slice(0, limit) : items;
  const max = Math.max(...shown.map((c) => c.count), 1);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {shown.map((c) => (
        <Link key={c.key} href={jobsLink(c.label, c.ids)} className="dash-bar" title={c.label}>
          <span className="dash-bar-label">{c.label}</span>
          <span className="dash-bar-track">
            <span style={{ width: `${(c.count / max) * 100}%`, background: colour?.(c) ?? "var(--action-primary)" }} />
          </span>
          <b className="num">{c.count.toLocaleString("en-AE")}</b>
        </Link>
      ))}
      {limit && items.length > limit && (
        <div style={{ fontSize: 13, color: "var(--text-muted)" }}>+ {items.length - limit} more</div>
      )}
    </div>
  );
}
