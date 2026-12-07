"use client";

/**
 * Editable tab body (design brief S3), rendered from the shared field
 * config and saved through the per-tab PATCH endpoint with autosave.
 *
 * The config decides which fields exist and when they show; the server
 * decides what is valid, what is calculated, and whether this user may edit.
 * Nothing about a particular tab is hard-coded here.
 */

import { Fragment, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Icon, Input } from "@/design-system";
import { isFieldVisible, type FieldDef, type TabDef } from "@/lib/fieldConfig";
import { ApiError, apiFetch } from "@/lib/api";
import type { AvmCheck, Suggestion, TabState } from "@/lib/jobs";
import { useOptions } from "@/lib/options";
import { useTabAutosave, type SaveStatus } from "@/lib/useTabAutosave";
import { ChecklistUploads } from "./ChecklistUploads";
import { CoiCard } from "./CoiCard";
import { FieldInput, formatComputed } from "./FieldInput";
import { MapPreview } from "./MapPreview";
import { MediaTab } from "./MediaTab";
import { SuggestionItem } from "./Suggestions";
import { Banner, F } from "./ui";
import { ValuePanel } from "./ValuePanel";

type Props = {
  jobId: string;
  tab: TabDef;
  state: TabState;
  /** Every tab's saved values plus `bank`, for rules that cross tabs. */
  allValues: Record<string, unknown>;
  /** Fields entered elsewhere on the page, not autosaved here (the call
   * status, remark and booked date are logged with Save call). */
  omit?: string[];
  /** The peer reviewer's suggestions on this lead, shown under their fields. */
  suggestions?: Suggestion[];
  /** This user (the valuer) may accept or decline them. */
  canDecide?: boolean;
};


/** Fields that need the full width: long text and pick-lists. */
const WIDE = new Set(["textarea", "library", "multiselect", "storeys"]);
const COI_IN_CARD = new Set(["coi_suggestion", "coi_confirmed"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function TabEditor({ jobId, tab, state, allValues, omit, suggestions, canDecide }: Props) {
  const { data: options, isError: optionsFailed } = useOptions();
  const save = useTabAutosave(jobId, tab.key, state);
  // The peer reviewer, during review: what they change is saved at once and
  // recorded on the lead (the valuer is told).
  const suggesting = Boolean(state.can_suggest);
  const suggest = useSuggest(jobId, tab.key);
  const open = (suggestions ?? []).filter((s) => s.tab === tab.key && s.status === "open");

  // Photos and documents have no form fields: they are files. Photos also
  // shows the location map from the coordinates.
  if (tab.key === "photos" || tab.key === "documents") {
    const address = (allValues.address ?? {}) as Record<string, unknown>;
    return (
      <>
        {tab.key === "photos" && <MapPreview latitude={address.latitude} longitude={address.longitude} />}
        <MediaTab jobId={jobId} kind={tab.key} />
      </>
    );
  }

  if (tab.fields.length === 0) {
    return (
      <p style={{ fontSize: 15, color: "var(--text-muted)", margin: 0 }}>
        Nothing to enter on this tab yet.
      </p>
    );
  }

  const suggested = Object.fromEntries(open.map((s) => [s.field, s.new]));
  const merged = suggesting ? { ...state.values, ...suggested, ...suggest.draft } : { ...state.values, ...save.draft };
  // Rules can reach across tabs, and a field just edited here can change
  // what is visible here before it has even been saved.
  // On Valuation the AVM check follows the Market Value as it is typed, so the
  // deviation reason appears or goes before anything is saved. The threshold
  // is the server's.
  const liveMv = toNumber(merged.market_value);
  const avm = tab.key === "valuation" ? liveAvm(allValues.avm as Partial<AvmCheck> | undefined, liveMv) : undefined;
  const context = { ...allValues, ...(avm ? { avm } : {}), [tab.key]: merged };
  // The COI suggestion and who confirmed it are shown in the COI card instead.
  const visible = tab.fields.filter(
    (f) => isFieldVisible(f, context) && !omit?.includes(f.key) && !COI_IN_CARD.has(f.key),
  );

  const paused = save.status === "conflict" || save.status === "blocked";
  // Uploads and demo data follow the real edit right; fields also open up
  // for the reviewer's suggestions.
  const editable = state.can_edit && !paused;
  const tabReadOnly = !(editable || suggesting);
  const label = (key: string) => tab.fields.find((f) => f.key === key)?.label ?? key;
  const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  // Required fields still to fill in, shown on the field and listed at the top,
  // to everyone who opens the tab (QA #9).
  // A field the server requires because of another answer (the Reinstatement
  // Value once the wording has a [●]) is flagged the same way.
  const serverMissing = new Set(state.completion?.missing ?? []);
  const missing = visible.filter(
    (f) => (f.required || serverMissing.has(f.label)) && !f.calculated && empty(merged[f.key]),
  );
  // What else the server counts as missing (COI consent, the inspector, the
  // booking): items that aren't a field on this form.
  const fieldLabels = new Set(visible.map((f) => f.label));
  const otherMissing = (state.completion?.missing ?? []).filter((m) => !fieldLabels.has(m));
  const jump = (key: string) => {
    const el = document.getElementById(`field-${tab.key}-${key}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
  };
  const remaining = missing.length + otherMissing.length;
  const tabEditable = state.can_edit || suggesting;
  const chipStyle = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    border: "1px solid var(--red-200)",
    background: "var(--red-50)",
    color: "var(--text-error)",
    borderRadius: 999,
    padding: "3px 12px",
    fontFamily: "inherit",
    fontSize: 13,
  } as const;
  const jumpToCallForm = () => {
    const el = document.getElementById("call-form") ?? document.getElementById("section-scheduling");
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    (el?.matches("input, select, textarea, button") ? el : el?.querySelector<HTMLElement>("input, select, textarea, button"))
      ?.focus({ preventScroll: true });
  };
  const summary = (tab.key === "summary" ? merged : (allValues.summary as Record<string, unknown> | undefined)) ?? {};
  const propertyCategory = typeof summary.property_category === "string" ? summary.property_category : undefined;

  const gridStyle = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "14px 20px" } as const;
  const groupKeys = new Set((tab.groups ?? []).map((g) => g.key));
  const sections = {
    ungrouped: visible.filter((f) => !f.group || !groupKeys.has(f.group)),
    byGroup: Object.fromEntries(
      (tab.groups ?? []).map((g) => [g.key, visible.filter((f) => f.group === g.key)]),
    ) as Record<string, FieldDef[]>,
  };
  // Until a document type is picked its numbers can't apply, so only the
  // type is shown (and only while nothing else in the group is filled in).
  const titleDocEmpty = (fields: FieldDef[]) =>
    empty(merged.title_doc_type) && fields.every((f) => f.key === "title_doc_type" || f.calculated || empty(merged[f.key]));
  const set = (key: string, v: unknown) => (suggesting ? suggest.setField : save.setField)(key, v);
  const errors = suggesting ? suggest.errors : save.errors;
  // Latitude and longitude are one pasted pair on the address tab (editors only).
  const pasteCoords =
    tab.key === "address" && !tabReadOnly && visible.some((f) => f.key === "latitude") && visible.some((f) => f.key === "longitude");

  const renderFields = (fields: FieldDef[]) =>
    fields.map((field) => {
      if (pasteCoords && field.key === "longitude") return null;
      if (pasteCoords && field.key === "latitude") {
        return (
          <div key="coordinates" id={`field-${tab.key}-latitude`} style={{ gridColumn: "1 / -1", minWidth: 0 }}>
            <CoordinatesField
              id={`input-${tab.key}-coordinates`}
              lat={merged.latitude}
              long={merged.longitude}
              error={errors.latitude || errors.longitude}
              onSave={(a, b) => {
                set("latitude", a);
                set("longitude", b);
              }}
            />
            <MapPreview latitude={merged.latitude} longitude={merged.longitude} />
          </div>
        );
      }
      // Built Year follows a Built Date, so it's only typed when there's no date (QA #14).
      const followsDate = field.key === "built_about" && Boolean(merged.built_date);
      const readOnly = tabReadOnly || field.calculated || followsDate || state.read_only_fields.includes(field.key);
      const isMissing = missing.includes(field);
      const inputId = `input-${tab.key}-${field.key}`;
      const errorId = `err-${tab.key}-${field.key}`;
      const hasError = Boolean(errors[field.key]);
      const visibleHelp = field.key === "coi_check";
      const describedBy = [hasError ? errorId : "", visibleHelp && field.help_text ? `${inputId}-help` : ""].filter(Boolean).join(" ") || undefined;
      if (tab.key === "valuation" && field.key === "market_value") {
        return (
          <div key={field.key} id={`field-${tab.key}-${field.key}`} style={{ gridColumn: "1 / -1", minWidth: 0 }}>
            <ValuePanel
              field={field}
              value={merged[field.key]}
              onChange={(v) => set(field.key, v)}
              readOnly={readOnly}
              invalid={hasError}
              error={errors[field.key]}
              computed={state.computed}
              avm={avm}
              liveMv={liveMv}
              id={inputId}
              errorId={errorId}
              missing={isMissing}
            />
            {!suggesting && open.filter((s) => s.field === field.key).map((s) => (
              <div key={s.id} style={{ marginTop: 8 }}>
                <SuggestionItem jobId={jobId} s={s} canDecide={Boolean(canDecide)} compact />
              </div>
            ))}
            {suggesting && field.key in suggested && !(field.key in suggest.draft) && (
              <div className="sugg-tag"><Icon name="sparkles" size={12} /> Suggested · saved value: {String(state.values[field.key] ?? "(empty)")}</div>
            )}
          </div>
        );
      }
      return (
        <Fragment key={field.key}>
          {field.key === "coi_check" && (
            <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
              <CoiCard jobId={jobId} />
            </div>
          )}
          <div id={`field-${tab.key}-${field.key}`} style={{ gridColumn: WIDE.has(field.type) ? "1 / -1" : undefined, minWidth: 0 }}>
            <F
              label={
                <>
                  {field.label}
                  {isMissing && <span className="field-missing">Required</span>}
                </>
              }
              htmlFor={inputId}
              required={field.required}
              errorId={errorId}
              error={errors[field.key]}
              helper={field.help_text || undefined}
              helperVisible={visibleHelp}
            >
              {field.calculated ? (
                <ComputedValue field={field} value={state.computed[field.key]} />
              ) : (
                <FieldInput
                  field={field}
                  value={merged[field.key]}
                  onChange={(v) => {
                    set(field.key, v);
                    // Picking a Built Date fills in the Built Year straight away.
                    if (field.key === "built_date" && typeof v === "string" && /^\d{4}-/.test(v)) set("built_about", Number(v.slice(0, 4)));
                  }}
                  options={options?.[field.options_key ?? ""] ?? []}
                  users={options?.users ?? []}
                  readOnly={readOnly}
                  invalid={hasError}
                  propertyCategory={propertyCategory}
                  siblings={merged}
                  id={inputId}
                  required={field.required}
                  describedBy={describedBy}
                />
              )}
            </F>
            {!suggesting && open.filter((s) => s.field === field.key).map((s) => (
              <div key={s.id} style={{ marginTop: 8 }}>
                <SuggestionItem jobId={jobId} s={s} canDecide={Boolean(canDecide)} compact />
              </div>
            ))}
            {suggesting && field.key in suggested && !(field.key in suggest.draft) && (
              <div className="sugg-tag"><Icon name="sparkles" size={12} /> Suggested · saved value: {String(state.values[field.key] ?? "(empty)")}</div>
            )}
          </div>
          {/* A conflict of interest needs the client's consent, uploaded here. */}
          {field.key === "coi_check" && merged.coi_check === "yes" && (
            <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
              <ChecklistUploads jobId={jobId} mode="coi" canEdit={editable} inline
                lockedReason={state.read_only_reason} />
            </div>
          )}
        </Fragment>
      );
    });

  return (
    <div>
      <div className="row" style={{ justifyContent: "flex-end", gap: 12, marginBottom: 12, minHeight: 22 }}>
        {state.can_edit && <SaveIndicator status={save.status} dirty={save.dirty} onRetry={save.retry} />}
        {suggesting && suggest.status && (
          <span style={{ fontSize: 13, color: suggest.status === "error" ? "var(--text-error)" : "var(--purple-600)" }}>
            {suggest.status === "saving" ? "Saving…" : suggest.status === "error" ? "Couldn't save" : "Saved · the valuer is told"}
          </span>
        )}
      </div>

      {suggesting && (
        <Banner tone="purple" icon="sparkles">
          You&apos;re reviewing. Changes you make here are saved straight away and listed on the lead; the valuer is told. Then Approve or Return to valuer.
        </Banner>
      )}

      {/* Another role's stage is shown read-only without an error; locked or
          frozen jobs still say why. */}
      {!state.can_edit && !suggesting && state.read_only_reason && state.read_only_code !== "forbidden" && (
        <Banner tone="blue" icon="lock">
          {state.read_only_reason}
        </Banner>
      )}

      <div role="status" aria-live="polite" aria-atomic="true" style={{ marginBottom: remaining > 0 ? 16 : 0, fontSize: 13 }}>
        {remaining > 0 ? (
          <>
            <div style={{ color: "var(--text-error)", fontWeight: 700, marginBottom: 6 }}>
              {remaining} required {remaining === 1 ? "item" : "items"} left on this section
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              {otherMissing.map((m) =>
                m === BOOKED_LABEL ? (
                  <button key={m} type="button" onClick={jumpToCallForm} style={{ ...chipStyle, cursor: "pointer" }}>
                    <Icon name="circle-alert" size={14} />
                    <span className="sr-only">Missing: </span>
                    {m}
                  </button>
                ) : (
                  <span key={m} style={{ ...chipStyle, minHeight: 0 }}>
                    <Icon name="circle-alert" size={14} />
                    <span className="sr-only">Missing: </span>
                    {m}
                  </span>
                ),
              )}
              {missing.map((f) => (
                <button key={f.key} type="button" onClick={() => jump(f.key)} style={{ ...chipStyle, cursor: "pointer" }}>
                  <Icon name="circle-alert" size={14} />
                  <span className="sr-only">Missing: </span>
                  {f.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          tabEditable && <span style={{ color: "var(--text-muted)" }}>All required fields are filled in</span>
        )}
      </div>

      {save.status === "blocked" && save.notice && (
        <Banner tone="red" icon="circle-alert">
          {save.notice} Your latest changes were not saved.
        </Banner>
      )}

      {save.conflict && (
        <ConflictBanner
          mine={save.pending}
          theirs={save.conflict.values}
          baseline={state.values}
          label={label}
          onDiscard={save.discardMine}
          onReapply={save.reapplyMine}
        />
      )}

      {optionsFailed && (
        <Banner tone="amber" icon="triangle-alert">
          Couldn&apos;t load the dropdown options, so selects may appear empty. Reload to try again.
        </Banner>
      )}

      {tab.groups?.length ? (
        <>
          {sections.ungrouped.length > 0 && <div className="form-grid" style={gridStyle}>{renderFields(sections.ungrouped)}</div>}
          {tab.groups.map((g) => {
            const fields = sections.byGroup[g.key] ?? [];
            if (fields.length === 0) return null;
            const left = missing.filter((f) => f.group === g.key).length;
            const headId = `grp-${tab.key}-${g.key}`;
            const collapsed = g.key === "title_document" && titleDocEmpty(fields);
            return (
              <section key={g.key} aria-labelledby={headId} style={{ marginTop: 22 }}>
                <h3 id={headId} className="row" style={{ fontSize: 15, fontWeight: 700, margin: "0 0 10px", gap: 8 }}>
                  {g.label}
                  {left > 0 && (
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-error)" }}>{left} required left</span>
                  )}
                </h3>
                <div className="form-grid" style={gridStyle}>
                  {collapsed ? (
                    <>
                      {renderFields(fields.filter((f) => f.key === "title_doc_type"))}
                      <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
                        Pick the document type to enter its numbers.
                      </p>
                    </>
                  ) : (
                    renderFields(fields)
                  )}
                </div>
              </section>
            );
          })}
        </>
      ) : (
        <div className="form-grid" style={gridStyle}>{renderFields(visible)}</div>
      )}


      {tab.key === "checklist" && (merged.makani_photo === true || merged.dewa_photo === true) && (
        <ChecklistUploads
          jobId={jobId}
          mode="photos"
          makani={merged.makani_photo === true}
          dewa={merged.dewa_photo === true}
          canEdit={editable}
          lockedReason={state.read_only_reason}
        />
      )}
    </div>
  );
}

const BOOKED_LABEL = "Inspection booked";
const COORDS_RE = /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*[NS]?\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*[EW]?\s*$/i;

/** One box for the pair Google Maps copies ("25.2048, 55.2708"). Dubai's
 * longitude (51–56.5) is easy to paste first, so that order is swapped. */
function CoordinatesField({ id, lat, long, error, onSave }: {
  id: string;
  lat: unknown;
  long: unknown;
  error?: string;
  onSave: (lat: number, long: number) => void;
}) {
  const fromValues = lat !== null && lat !== undefined && lat !== "" && long !== null && long !== undefined && long !== ""
    ? `${lat}, ${long}` : "";
  const [text, setText] = useState(fromValues);
  const [local, setLocal] = useState("");
  const [note, setNote] = useState("");
  // Follow the saved values when they change (adjusted during render, not in an effect).
  const [seen, setSeen] = useState(fromValues);
  if (seen !== fromValues) {
    setSeen(fromValues);
    setText(fromValues);
  }

  const commit = () => {
    if (text.trim() === "" || text === fromValues) { setLocal(""); return; }
    const m = COORDS_RE.exec(text);
    let a = m ? Number(m[1]) : NaN;
    let b = m ? Number(m[2]) : NaN;
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      setNote("");
      setLocal("Paste both numbers, e.g. 25.2048, 55.2708");
      return;
    }
    setLocal("");
    if (a >= 51 && a <= 56.5 && b >= 22.5 && b <= 26.5) {
      [a, b] = [b, a];
      setNote("Swapped to latitude, longitude.");
    } else setNote("");
    setText(`${a}, ${b}`);
    onSave(a, b);
  };
  const shown = local || error;
  return (
    <F label="Coordinates (paste from Google Maps)" htmlFor={id} errorId={`${id}-err`} error={shown}>
      <Input
        id={id}
        value={text}
        placeholder="25.2048, 55.2708"
        inputMode="decimal"
        invalid={Boolean(shown)}
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown ? `${id}-err` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
      />
      {note && <div role="status" style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 4 }}>{note}</div>}
    </F>
  );
}

/** The reviewer's edits, each saved shortly after typing stops and recorded
 * on the lead (the valuer is told). Setting it back undoes the record. */
function useSuggest(jobId: string, tabKey: string) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"" | "saving" | "sent" | "error">("");
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);

  const send = async (field: string, value: unknown) => {
    setStatus("saving");
    try {
      await apiFetch(`/api/jobs/${jobId}/suggestions/`, {
        method: "POST",
        body: JSON.stringify({ tab: tabKey, field, value }),
      });
      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)));
      await qc.invalidateQueries({ queryKey: ["jobs", jobId] });
      setDraft((d) => (Object.is(d[field], value) ? Object.fromEntries(Object.entries(d).filter(([k]) => k !== field)) : d));
      setStatus("sent");
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { errors?: Record<string, string> } | null) : null;
      setErrors((e) => ({ ...e, [field]: body?.errors?.[field] ?? (err instanceof Error ? err.message : "Couldn't send") }));
      setStatus("error");
    }
  };
  const setField = (field: string, value: unknown) => {
    setDraft((d) => ({ ...d, [field]: value }));
    clearTimeout(timers.current[field]);
    timers.current[field] = setTimeout(() => void send(field, value), 900);
  };
  return { draft, errors, status, setField };
}

function ComputedValue({ field, value }: { field: FieldDef; value: unknown }) {
  // Scheduling: the contact's phone is tap-to-call, the map opens Google Maps.
  const link =
    typeof value === "string" && value
      ? field.key === "contact_number"
        ? `tel:${value.replace(/[^+0-9]/g, "")}`
        : field.key === "map_link"
          ? value
          : null
      : null;
  if (link) {
    return (
      <a
        href={link}
        target={field.key === "map_link" ? "_blank" : undefined}
        rel="noopener noreferrer"
        className="row"
        style={{ gap: 8, minHeight: 44, padding: "0 14px", borderRadius: 6, background: "var(--surface-subtle)",
          color: "var(--text-accent)", fontWeight: 700, textDecoration: "none" }}
      >
        <Icon name={field.key === "map_link" ? "map-pin" : "phone"} size={16} />
        {field.key === "map_link" ? "Open in Google Maps" : String(value)}
      </a>
    );
  }
  return (
    <div
      className="num"
      style={{
        fontSize: 15,
        minHeight: 44,
        display: "flex",
        alignItems: "center",
        padding: "0 14px",
        borderRadius: 6,
        background: "var(--surface-subtle)",
        color: "var(--text-secondary)",
      }}
    >
      {formatComputed(field.key, value)}
    </div>
  );
}

/** A typed figure as a number: commas stripped; NaN when empty. */
function toNumber(v: unknown): number {
  if (v === null || v === undefined || v === "") return NaN;
  return Number(String(v).replace(/,/g, ""));
}

/** The server's AVM check with `over_threshold` (and the deviation) worked
 * out again from the Market Value as typed. */
function liveAvm(check: Partial<AvmCheck> | undefined, mv: number): Partial<AvmCheck> {
  const base = check ?? {};
  const suggested = toNumber(base.suggested_value);
  const threshold = Number(base.threshold_pct);
  const finite = Boolean(base.run_id) && Number.isFinite(mv) && Number.isFinite(suggested) && suggested !== 0;
  const dev = finite ? ((mv - suggested) / suggested) * 100 : NaN;
  return {
    ...base,
    deviation_pct: Number.isFinite(dev) ? dev.toFixed(2) : null,
    over_threshold: Number.isFinite(dev) && Number.isFinite(threshold) && Math.abs(dev) > threshold,
  };
}

function SaveIndicator({ status, dirty, onRetry }: { status: SaveStatus; dirty: boolean; onRetry: () => void }) {
  const base = { fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 } as const;
  if (status === "saving") return <span style={{ ...base, color: "var(--text-muted)" }}>Saving…</span>;
  if (status === "error") {
    return (
      <span style={{ ...base, color: "var(--text-error)" }}>
        <Icon name="circle-alert" size={14} /> Couldn&apos;t save
        <button
          type="button"
          onClick={onRetry}
          style={{ border: 0, background: "none", color: "var(--text-accent)", cursor: "pointer", fontFamily: "inherit", fontSize: 13, padding: 0 }}
        >
          Retry
        </button>
      </span>
    );
  }
  if (status === "conflict" || status === "blocked") {
    return <span style={{ ...base, color: "var(--text-error)" }}>Not saved</span>;
  }
  if (dirty) return <span style={{ ...base, color: "var(--text-muted)" }}>Unsaved changes</span>;
  if (status === "saved") {
    return (
      <span style={{ ...base, color: "var(--green-600)" }}>
        <Icon name="check" size={14} /> All changes saved
      </span>
    );
  }
  return null;
}

function ConflictBanner({
  mine,
  theirs,
  baseline,
  label,
  onDiscard,
  onReapply,
}: {
  mine: Record<string, unknown>;
  theirs: Record<string, unknown>;
  baseline: Record<string, unknown>;
  label: (key: string) => string;
  onDiscard: () => void;
  onReapply: () => void;
}) {
  const myKeys = Object.keys(mine).filter((k) => !same(mine[k], theirs[k]));
  // Fields the other person changed since this page loaded: re-applying my
  // edits to any of these would overwrite theirs.
  const overlap = myKeys.filter((k) => !same(theirs[k], baseline[k]));

  return (
    <Banner
      tone="red"
      icon="users"
      right={
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" variant="outline" onClick={onReapply}>
            Re-apply my changes
          </Button>
          <Button size="sm" onClick={onDiscard}>
            Use their version
          </Button>
        </div>
      }
    >
      <b style={{ fontWeight: 500 }}>Someone else saved this tab first.</b> Their version is the one on record and your
      changes were not applied.
      {myKeys.length > 0 && <> Your unsaved edits: {myKeys.map(label).join(", ")}.</>}
      {overlap.length > 0 && (
        <>
          {" "}
          <b style={{ fontWeight: 500 }}>You both changed: {overlap.map(label).join(", ")}</b> — re-applying would overwrite
          theirs.
        </>
      )}
    </Banner>
  );
}
