"use client";

/**
 * One form control per config field type (CLAUDE.md §8: config-driven
 * fields). The same component renders the read-only view, so a locked or
 * not-yours tab shows labels ("Mortgage Security") rather than the stored
 * keys ("mortgage_security") or record ids.
 */

import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Button, Icon, Input, Select, Textarea } from "@/design-system";
import { ApiError, apiFetch } from "@/lib/api";
import type { FieldDef } from "@/lib/fieldConfig";
import type { Option, UserOption } from "@/lib/options";
import { DatePicker } from "./DatePicker";
import { formatDate, formatDateTime } from "./format";
import { Chip } from "./ui";

type Props = {
  field: FieldDef;
  value: unknown;
  onChange: (value: unknown) => void;
  options: Option[];
  users: UserOption[];
  readOnly: boolean;
  invalid?: boolean;
  /** The job's property category: library entries are offered for it only. */
  propertyCategory?: string;
  /** The rest of the tab's values (the storeys follow the floors and basement). */
  siblings?: Record<string, unknown>;
  /** The control's id (the label's htmlFor), and its required / described-by semantics. */
  id?: string;
  required?: boolean;
  describedBy?: string;
};

type A11y = Record<string, unknown>;

/** Storeys of a villa, townhouse, duplex or custom villa (backend apps/jobs/constants.STOREYS). */
const STOREYS: [string, string][] = [
  ["basement", "Basement"], ["ground", "Ground floor"], ["first", "First floor"], ["second", "Second floor"],
  ["third", "Third floor"], ["fourth", "Fourth floor"], ["fifth", "Fifth floor"],
];

/** `floors` storeys from the ground up: 1 is the ground floor only, 3 is G+2 (backend storeys_for). */
export function storeysFor(floors: unknown, basement: unknown): [string, string][] {
  const count = Math.max(1, Math.min(Number(floors) || 1, 6));
  const storeys = STOREYS.filter(([k]) => k !== "basement").slice(0, count);
  return [...(basement === true ? [STOREYS[0]] : []), ...storeys];
}

/** Coordinates keep their decimals; every other figure is a whole number. */
const KEEPS_DECIMALS = new Set(["latitude", "longitude", "bua_sqm", "plot_area_sqm"]);
/** Years read as "2015", never "2,015". */
const NO_SEPARATORS = new Set(["built_about"]);

/** "1250000.00" -> "1,250,000". Text that isn't a number is shown as typed. */
export function formatWhole(value: unknown): string {
  const raw = str(value).replace(/,/g, "").trim();
  if (raw === "") return "";
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : str(value);
}

type LibraryEntry = { title: string; body: string };

const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const labelFor = (options: Option[], value: unknown) =>
  options.find((o) => String(o.value) === String(value))?.label ?? str(value);

/** `<input type=datetime-local>` wants local wall time, the API speaks ISO. */
function toLocalInput(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function FieldInput({ field, value, onChange, options, users, readOnly, invalid, propertyCategory, siblings, id, required, describedBy }: Props) {
  const a11y: A11y = { id, "aria-required": required || undefined, "aria-invalid": invalid || undefined, "aria-describedby": describedBy };
  const choices = field.type === "user" ? users : options;

  if (readOnly) return <ReadOnlyValue field={field} value={value} choices={choices} />;

  switch (field.type) {
    case "text":
      // The contact's phone starts with the UAE code; the server tidies the
      // rest (050 123 4567 -> +971 50 123 4567).
      if (field.key === "contact_number") {
        return (
          <Input {...a11y} type="tel" inputMode="tel" placeholder="+971 50 123 4567" value={str(value)} invalid={invalid}
            onFocus={() => !str(value) && onChange("+971 ")} onChange={(e) => onChange(e.target.value)} />
        );
      }
      return <Input {...a11y} value={str(value)} invalid={invalid} onChange={(e) => onChange(e.target.value)} />;

    case "textarea":
      return <Textarea {...a11y} rows={3} value={str(value)} invalid={invalid} onChange={(e) => onChange(e.target.value)} />;

    case "number":
    case "decimal":
      if (KEEPS_DECIMALS.has(field.key) || NO_SEPARATORS.has(field.key)) {
        return (
          <Input {...a11y} className="num" inputMode="decimal" value={str(value)} invalid={invalid}
            onChange={(e) => onChange(e.target.value)} />
        );
      }
      return <WholeNumberInput a11y={a11y} value={value} invalid={invalid} onChange={onChange} />;

    case "names":
      return <NamesInput a11y={a11y} value={value} invalid={invalid} onChange={onChange} />;

    case "boolean":
      return (
        <Dropdown
          a11y={a11y}
          value={value === true ? "yes" : value === false ? "no" : ""}
          choices={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] as Option[]}
          invalid={invalid}
          onChange={(v) => onChange(v === "yes" ? true : v === "no" ? false : null)}
        />
      );

    case "date":
      return <DatePicker value={str(value)} invalid={invalid} onConfirm={(v) => onChange(v || null)} />;

    case "datetime":
      return (
        <DatePicker
          withTime
          value={toLocalInput(value)}
          invalid={invalid}
          onConfirm={(v) => onChange(v ? new Date(v).toISOString() : null)}
        />
      );

    case "select":
      if (field.free_text && !field.dropdown) {
        const listId = `suggest-${field.key}`;
        return (
          <>
            <Input {...a11y} list={listId} value={str(value)} invalid={invalid} onChange={(e) => onChange(e.target.value)} />
            <datalist id={listId}>
              {options.map((o) => (
                <option key={String(o.value)} value={o.label} />
              ))}
            </datalist>
          </>
        );
      }
      return <Dropdown a11y={a11y} value={value} choices={options} invalid={invalid} onChange={onChange} />;

    case "user":
      return <Dropdown a11y={a11y} value={value} choices={users} invalid={invalid} onChange={onChange} />;

    case "multiselect":
      return (
        <MultiDropdown
          a11y={a11y}
          value={Array.isArray(value) ? (value as string[]) : []}
          options={options}
          custom={Boolean(field.custom)}
          invalid={invalid}
          onChange={onChange}
          // The room lists by storey are long: searchable, A to Z (QA #13).
          searchable={field.key.startsWith("accommodation_by_storey.")}
        />
      );

    case "storeys": {
      // One block of rooms per storey, each with the full list and Custom.
      const byStorey = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, string[]>;
      return (
        <div style={{ display: "grid", gap: 12 }}>
          {storeysFor(siblings?.floors_above_ground, siblings?.has_basement).map(([key, label]) => (
            <div key={key} style={{ padding: 12, borderRadius: 8, border: "1px solid var(--border-subtle)" }}>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>{label}</div>
              <FieldInput
                field={{ ...field, key: `${field.key}.${key}`, type: "multiselect", custom: true }}
                value={byStorey[key] ?? []}
                onChange={(rooms) => onChange({ ...byStorey, [key]: rooms })}
                options={options}
                users={users}
                readOnly={false}
              />
            </div>
          ))}
        </div>
      );
    }

    case "library": {
      // Entries tagged with property categories (commentary) are offered only
      // for those. When the property type has its own wording, only that is
      // offered; otherwise the untagged entries are.
      const forType = propertyCategory ? options.filter((o) => o.categories?.includes(propertyCategory)) : [];
      const offered = forType.length
        ? forType
        : options.filter((o) => !o.categories?.length || (propertyCategory ? o.categories.includes(propertyCategory) : true));
      return (
        <LibraryField value={value} options={offered} invalid={invalid} onChange={onChange} append={Boolean(field.append)}
          filtered={offered.length < options.length} autoFill={field.key.endsWith("_commentary")} />
      );
    }

    default:
      return <ReadOnlyValue field={field} value={value} choices={choices} />;
  }
}

/** The commentary's "Fill in from this lead": the server fills what the
 * lead can answer (apps/reports/autofill); the form saves it as usual. */
function CommentaryFill({ text, onFill }: { text: string; onFill?: (text: string) => void }) {
  const params = useParams<{ id: string }>();
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fill = async () => {
    if (!params?.id || !onFill) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ text: string; left: string[] }>(`/api/jobs/${params.id}/commentary/fill/`, {
        method: "POST", body: JSON.stringify({ text }),
      });
      if (res.text !== text) onFill(res.text);
      setLeft(res.left);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 6, display: "grid", gap: 6 }}>
      <span>
        The xxxxx and [blanks] fill in from the ticked comparables and this lead. They fill automatically
        on Send for review; anything left is yours to write before it goes to the reviewer.
      </span>
      {onFill && params?.id && (
        <div>
          <Button size="sm" variant="soft" icon={<Icon name="sparkles" size={16} />} disabled={busy}
            onClick={() => void fill()}>
            {busy ? "Filling…" : "Fill in from this lead"}
          </Button>
        </div>
      )}
      {left && (
        <span style={{ color: left.length ? "#8a5300" : "var(--text-muted)" }}>
          {left.length
            ? `Still to write: ${left.slice(0, 6).join(", ")}${left.length > 6 ? " …" : ""}`
            : "Every blank is filled in."}
        </span>
      )}
      {error && <span style={{ color: "var(--text-error)" }}>{error}</span>}
    </div>
  );
}

/** Blanks still to fill in ("[date]", "[the client / the client's
 * representative]"): the report can't be issued while one is left (backend
 * apps/reports/context.unfilled_blanks). */
const BLANK = /\[[^[\]\n]{1,160}\]/g;

/** "[title deed / affection plan / floor plans]" offers each choice; a blank
 * with no choices ("[date]") is typed in. */
const choicesOf = (blank: string) =>
  blank.slice(1, -1).split(/\s+\/\s+/).map((c) => c.trim()).filter(Boolean);

/** One field per blank, outside the text box. Filling one writes the answer
 * into the text in place of the blank, so the report prints the finished
 * sentence and never the field itself. */
function Blanks({ text, autoFill, onFill }: { text: string; autoFill?: boolean; onFill?: (text: string) => void }) {
  const blanks = [...new Set((text.match(BLANK) ?? []).filter((b) => b !== "[●]"))];
  // The commentary templates' xxxxx and [blanks] also fill in from this lead
  // (the ticked comparables and its own fields), here on request and
  // automatically on Send for review.
  const commentary = autoFill && (blanks.length > 0 || text.includes("xxxxx"));
  if (!commentary && blanks.length === 0) return null;
  const fill = (blank: string, answer: string) => {
    const a = answer.trim();
    if (a && onFill) onFill(text.split(blank).join(a));
  };
  return (
    <div style={{ display: "grid", gap: 8, marginTop: 6 }}>
      {blanks.length > 0 && onFill && (
        <div className="blank-fields">
          <div style={{ fontSize: 13, color: "#8a5300" }}>
            Fill in {blanks.length === 1 ? "this blank" : `these ${blanks.length} blanks`}. Your answer goes into the text above.
          </div>
          {blanks.map((blank) => (
            <BlankField key={blank} blank={blank} onFill={(a) => fill(blank, a)} />
          ))}
        </div>
      )}
      {blanks.length > 0 && !onFill && (
        <div style={{ fontSize: 13, color: "#8a5300" }}>
          Fill in {blanks.length === 1 ? "this blank" : `these ${blanks.length} blanks`} before the report is issued:{" "}
          {blanks.slice(0, 6).join(", ")}
          {blanks.length > 6 ? " …" : ""}
        </div>
      )}
      {commentary && <CommentaryFill text={text} onFill={onFill} />}
    </div>
  );
}

const OTHER = "__other__";

function BlankField({ blank, onFill }: { blank: string; onFill: (answer: string) => void }) {
  const choices = choicesOf(blank);
  const [typing, setTyping] = useState(choices.length < 2);
  const [typed, setTyped] = useState("");
  // The blank's own wording says what it is: "the client / the client's representative".
  const inner = blank.slice(1, -1);
  const label = inner.length > 70 ? `${inner.slice(0, 68)}…` : inner;
  const apply = () => {
    if (typed.trim()) onFill(typed);
  };
  return (
    <label className="blank-field">
      <span className="blank-field-label" title={inner}>{label}</span>
      {typing ? (
        <span className="row" style={{ gap: 6 }}>
          <Input
            value={typed}
            placeholder={choices.length < 2 ? `Type the ${inner}` : "Type your own wording"}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                apply();
              }
            }}
            style={{ height: 36 }}
          />
          <Button size="sm" onClick={apply} disabled={!typed.trim()}>Fill in</Button>
          {choices.length >= 2 && (
            <Button size="sm" variant="ghost" onClick={() => setTyping(false)}>Back to list</Button>
          )}
        </span>
      ) : (
        <Select
          value=""
          placeholder="Choose…"
          options={[...choices.map((c) => ({ value: c, label: c })), { value: OTHER, label: "Other (type it in)" }]}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => {
            if (e.target.value === OTHER) setTyping(true);
            else if (e.target.value) onFill(e.target.value);
          }}
          style={{ height: 36 }}
        />
      )}
    </label>
  );
}

/** "Custom": type something the list doesn't have; it prints as typed. */
function CustomEntry({ onAdd }: { onAdd: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    if (t) onAdd(t.slice(0, 100));
    setText("");
    setOpen(false);
  };
  if (!open) {
    return (
      <Chip on={false} onClick={() => setOpen(true)}>
        + Custom
      </Chip>
    );
  }
  return (
    <span className="row" style={{ gap: 6, flex: "1 1 220px", minWidth: 0 }}>
      <Input
        autoFocus
        value={text}
        placeholder="Type it in"
        maxLength={100}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
          if (e.key === "Escape") setOpen(false);
        }}
        style={{ height: 36 }}
      />
      <Button size="sm" onClick={add}>
        Add
      </Button>
    </span>
  );
}

/** Figures are typed with or without thousands separators and shown with
 * them; the server rounds to whole numbers. The text stays as typed while
 * the field has focus, so the cursor never jumps. */
function WholeNumberInput({ a11y, value, invalid, onChange }: { a11y?: A11y; value: unknown; invalid?: boolean; onChange: (v: unknown) => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <Input
      {...a11y}
      className="num"
      inputMode="decimal"
      value={focused ? str(value) : formatWhole(value)}
      invalid={invalid}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => onChange(e.target.value.replace(/[^0-9.,-]/g, ""))}
    />
  );
}

/** Several names (owners, applicants): one line each, add or remove. */
function NamesInput({ a11y, value, invalid, onChange }: { a11y?: A11y; value: unknown; invalid?: boolean; onChange: (v: unknown) => void }) {
  const names = Array.isArray(value) ? (value as string[]) : str(value) ? [str(value)] : [];
  const rows = names.length ? names : [""];
  const set = (next: string[]) => onChange(next);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {rows.map((name, i) => (
        <div key={i} className="row" style={{ gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Input
              {...(i === 0 ? a11y : {})}
              value={name}
              invalid={invalid && i === 0}
              placeholder={i === 0 ? "Enter name" : "Enter another name"}
              onChange={(e) => set(rows.map((n, j) => (j === i ? e.target.value : n)))}
            />
          </div>
          {rows.length > 1 && (
            <button
              type="button"
              aria-label="Remove this name"
              onClick={() => set(rows.filter((_, j) => j !== i))}
              style={{ border: 0, background: "none", cursor: "pointer", display: "flex", padding: 4 }}
            >
              <Icon name="x" size={16} />
            </button>
          )}
        </div>
      ))}
      <div>
        <Button size="sm" variant="soft" icon={<Icon name="plus" size={16} />} onClick={() => set([...rows, ""])}>
          Add another
        </Button>
      </div>
    </div>
  );
}

/** Several choices from a list, as a dropdown: the selection reads in the
 * box, ticked in the list it opens. Custom entries (typed in) are kept. */
export function MultiDropdown({
  a11y,
  value,
  options,
  custom,
  invalid,
  onChange,
  searchable = false,
}: {
  a11y?: A11y;
  value: string[];
  options: Option[];
  custom: boolean;
  invalid?: boolean;
  onChange: (v: unknown) => void;
  /** A search box at the top, and the list in A to Z order. */
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const listed = new Set(options.map((o) => String(o.value)));
  const extra = value.filter((v) => !listed.has(v));
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const summary = value.map((v) => labelFor(options, v)).join(", ");
  let rows = [...options.map((o) => [String(o.value), o.label] as const), ...extra.map((v) => [v, v] as const)];
  if (searchable) {
    const q = query.trim().toLowerCase();
    rows = rows.filter(([, label]) => !q || label.toLowerCase().includes(q)).sort((a, b) => a[1].localeCompare(b[1]));
  }
  return (
    <div ref={ref} className="multi-dd">
      <button type="button" {...a11y} className={"multi-dd-box" + (invalid ? " invalid" : "")} aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <span className={summary ? "" : "placeholder"}>{summary || "Select…"}</span>
        {value.length > 1 && <span className="multi-dd-count">{value.length}</span>}
        <Icon name={open ? "chevron-up" : "chevron-down"} size={16} />
      </button>
      {open && (
        <div className="multi-dd-list" role="listbox" aria-multiselectable>
          {searchable && (
            <div style={{ padding: "6px 8px" }}>
              <Input autoFocus placeholder="Search rooms" value={query} onChange={(e) => setQuery(e.target.value)}
                style={{ height: 34, fontSize: 14 }} />
            </div>
          )}
          {options.length === 0 && !custom && <div className="multi-dd-empty">No options set up yet.</div>}
          {searchable && query && rows.length === 0 && <div className="multi-dd-empty">No room matches.</div>}
          {rows.map(
            ([v, label]) => (
              <label key={v} className="multi-dd-item">
                <input type="checkbox" checked={value.includes(v)} onChange={() => toggle(v)} />
                {label}
              </label>
            ),
          )}
          {custom && (
            <div style={{ padding: "6px 8px" }}>
              <CustomEntry onAdd={(text) => !value.includes(text) && onChange([...value, text])} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Dropdown({
  a11y,
  value,
  choices,
  invalid,
  onChange,
}: {
  a11y?: A11y;
  value: unknown;
  choices: Option[];
  invalid?: boolean;
  onChange: (v: unknown) => void;
}) {
  // Record ids are numbers; the dropdown only deals in strings.
  const pick = (v: string) => {
    const picked = choices.find((o) => String(o.value) === v);
    onChange(picked ? picked.value : "");
  };
  if (choices.some((o) => o.group)) return <GroupedSelect a11y={a11y} value={str(value)} choices={choices} invalid={invalid} onPick={pick} />;
  return (
    <Select
      {...a11y}
      value={str(value)}
      invalid={invalid}
      placeholder="Select…"
      options={choices.map((o) => ({ value: String(o.value), label: o.label }))}
      onChange={(e) => pick(e.target.value)}
    />
  );
}

/** A dropdown with its options under headings (Residential / Commercial),
 * styled as the design system's Select, which has no groups. */
function GroupedSelect({ a11y, value, choices, invalid, onPick }: {
  a11y?: A11y; value: string; choices: Option[]; invalid?: boolean; onPick: (v: string) => void;
}) {
  const groups = [...new Set(choices.map((o) => o.group ?? ""))];
  return (
    <div className="gselect">
      <select {...a11y} value={value} onChange={(e) => onPick(e.target.value)} className={(invalid ? "invalid " : "") + (value ? "" : "empty")}>
        <option value="">Select…</option>
        {groups.map((g) => {
          const items = choices.filter((o) => (o.group ?? "") === g).map((o) => (
            <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
          ));
          return g ? <optgroup key={g} label={g}>{items}</optgroup> : items;
        })}
      </select>
    </div>
  );
}

/* --- library text -------------------------------------------------------- */

/**
 * Report text the valuer picks from the library and then edits for this job.
 * Plain text on most tabs; a list of {title, body} entries where several are
 * picked (special assumptions, other matters). The server stores the job's
 * own copy, so editing here never touches the shared library.
 */
function LibraryField({
  value,
  options,
  invalid,
  onChange,
  append = false,
  filtered = false,
  autoFill = false,
}: {
  value: unknown;
  options: Option[];
  invalid?: boolean;
  onChange: (v: unknown) => void;
  append?: boolean;
  filtered?: boolean;
  autoFill?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const asList = Array.isArray(value);
  const entries = asList ? (value as LibraryEntry[]) : [];
  const picked = new Set(entries.map((e) => e.title));
  const onlyCustom = !asList && options.length > 0 && options.every((o) => o.label === "Custom" && !o.report_text);
  // Nothing in the library for this field (or this property type): no button.
  const noLibrary = onlyCustom || options.length === 0;

  const matches = options.filter(
    (o) =>
      // Custom can be added as often as needed; library entries once each.
      (!asList || o.label === "Custom" || !picked.has(o.label)) &&
      (o.label + " " + (o.report_text ?? "")).toLowerCase().includes(query.toLowerCase()),
  );

  const insert = (o: Option) => {
    if (asList) onChange([...entries, { title: o.label, body: o.report_text ?? "" }]);
    // Several entries can apply (assumptions): each one is added to the text.
    else if (append) onChange([str(value).trim(), o.report_text ?? ""].filter(Boolean).join("\n\n"));
    // One answer per field (a property is an apartment or a villa, not both):
    // choosing replaces the text rather than adding to it.
    else onChange(o.report_text ?? "");
    setOpen(false);
    setQuery("");
  };

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {asList ? (
        entries.map((entry, i) => (
          <div key={entry.title + i} style={{ border: "1px solid var(--border-subtle)", borderRadius: 8, padding: 12 }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
              <span style={{ fontSize: 15 }}>{entry.title}</span>
              <button
                type="button"
                aria-label={`Remove ${entry.title}`}
                onClick={() => onChange(entries.filter((_, j) => j !== i))}
                style={{ border: 0, background: "none", cursor: "pointer", display: "flex", padding: 4 }}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
            <Textarea
              rows={entry.body.length > 400 ? 8 : 4}
              value={entry.body}
              placeholder={entry.title === "Custom" ? "Write the paragraph for this report" : undefined}
              onChange={(e) => onChange(entries.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
            />
            <Blanks text={entry.body}
              onFill={(t) => onChange(entries.map((x, j) => (j === i ? { ...x, body: t } : x)))} />
          </div>
        ))
      ) : (
        <>
          <Textarea rows={str(value).length > 400 ? 8 : 4} value={str(value)} invalid={invalid}
            onChange={(e) => onChange(e.target.value)} />
          <Blanks text={str(value)} autoFill={autoFill} onFill={(t) => onChange(t)} />
        </>
      )}

      {/* Nothing in the library (or only Custom): the box above is it. */}
      {!noLibrary && (
        <div>
          <Button
            size="sm"
            variant="soft"
            icon={<Icon name={open ? "chevron-up" : "book-open"} size={16} />}
            onClick={() => setOpen(!open)}
          >
            {asList || append ? "Add from library" : str(value) ? "Replace from library" : "Choose from library"}
          </Button>
        </div>
      )}

      {open && !noLibrary && (
        <div style={{ display: "grid", gap: 10 }}>
          <Input placeholder="Search text library" value={query} onChange={(e) => setQuery(e.target.value)} />
          {matches.length === 0 && (
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
              {options.length === 0
                ? filtered
                  ? "No entries for this property category. Set the category on the Preliminary Check first."
                  : "The text library has no entries for this field yet."
                : "No matches."}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10 }}>
            {matches.map((o) => (
              <button
                key={String(o.value)}
                type="button"
                onClick={() => insert(o)}
                style={{
                  textAlign: "left",
                  fontFamily: "inherit",
                  padding: 12,
                  borderRadius: 8,
                  cursor: "pointer",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-card)",
                }}
              >
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span style={{ fontSize: 15 }}>{o.label}</span>
                  <Icon name="plus" size={16} color="var(--gray-500)" />
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--text-muted)",
                    marginTop: 4,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {o.report_text}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* --- read-only ------------------------------------------------------------ */

export function ReadOnlyValue({
  field,
  value,
  choices,
}: {
  field: FieldDef;
  value: unknown;
  choices: Option[];
}) {
  return <div style={{ fontSize: 15, minHeight: 24, whiteSpace: "pre-wrap" }}>{displayValue(field, value, choices)}</div>;
}

function displayValue(field: FieldDef, value: unknown, choices: Option[]): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (field.type) {
    case "boolean":
      return value ? "Yes" : "No";
    case "date":
      return formatDate(value as string);
    case "datetime":
      return formatDateTime(value as string);
    case "decimal":
      if (KEEPS_DECIMALS.has(field.key)) return str(value);
      return /\(AED/.test(field.label) ? `AED ${formatWhole(value)}` : formatWhole(value);
    case "number":
      return NO_SEPARATORS.has(field.key) ? str(value) : formatWhole(value);
    case "names":
      return Array.isArray(value) && value.length ? value.join(", ") : str(value) || "—";
    case "select":
    case "user":
      return field.free_text ? str(value) : labelFor(choices, value);
    case "multiselect":
      return Array.isArray(value) && value.length ? value.map((v) => labelFor(choices, v)).join(", ") : "—";
    case "storeys": {
      const byStorey = (value && typeof value === "object" ? value : {}) as Record<string, string[]>;
      const lines = STOREYS.filter(([k]) => byStorey[k]?.length).map(
        ([k, label]) => `${label}: ${byStorey[k].map((v) => labelFor(choices, v)).join(", ")}`,
      );
      return lines.length ? lines.join("\n") : "—";
    }
    case "library":
      return Array.isArray(value)
        ? value.length
          ? (value as LibraryEntry[]).map((e) => e.title).join(", ")
          : "—"
        : str(value);
    default:
      return str(value);
  }
}

/** Server-derived values (sqft, DMS, rate/sqft ...) are shown, never edited. */
export function formatComputed(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  // No decimals anywhere: areas, rates and values are rounded.
  if (key.endsWith("_sqft") && !key.includes("rate")) return `${formatWhole(value)} sqft`;
  if (key.endsWith("_sqm")) return `${formatWhole(value)} sqm`;
  if (key === "market_value_rate_per_sqft") return `AED ${formatWhole(value)} / sqft`;
  if (key === "forced_sale_value") return `AED ${formatWhole(value)}`;
  if (key === "report_date") return formatDate(value as string);
  if (key === "remaining_economic_life") return `${str(value)} years`;
  if (key === "inspection_booked_at") return formatDateTime(value as string);
  return str(value);
}
