"use client";

/**
 * New instruction (design brief S2): upload and label the document that came
 * with the request first (shown beside the form so ops can follow it), then
 * the minimum needed to open a job, plus who is on it. The rest is entered in
 * the workspace afterwards.
 *
 * Built from the field config, like the workspace tabs, and saved through
 * POST /api/jobs/, which applies the values with the same validation as a tab
 * edit. The server creates the job, its property and its tab rows in one go.
 *
 * The uploaded file is never read. "Fetch data" looks the property up in
 * Property Monitor and Bayut data by its identifiers; it stays disabled until
 * GET /api/property-lookup/ says a source is connected. It only fills fields
 * that are still empty, never blocks the form, and creating an instruction
 * never depends on it.
 */

import "./new-instruction.css";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Icon, Input, Select } from "@/design-system";
import { FieldInput } from "@/components/vp/FieldInput";
import { Banner, F, PageHead, Section, Shell } from "@/components/vp/ui";
import { ApiError, apiFetch } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { isFieldVisible, useFieldConfig, type FieldDef } from "@/lib/fieldConfig";
import { useOptions } from "@/lib/options";
import { DocumentPreview } from "./DocumentPreview";
import { FetchedRecord, type FetchedRow } from "./FetchedRecord";

/** Field keys, grouped as the form shows them. Must be a subset of what the
 * server accepts (backend/apps/jobs/intake.py INTAKE_FIELDS). */
const SECTIONS: { title: string; sub?: string; keys: string[] }[] = [
  {
    title: "Client",
    sub: "Mortgage work is for a bank (its code and billing address come from the bank master); audit and internal work names the client.",
    // One date: the instruction's. When the request arrived is on the Instructions tab if it differs.
    keys: ["purpose", "bank", "bank_reference_no", "client_name", "date_of_instruction"],
  },
  {
    title: "Property",
    keys: ["property_category", "unit_number", "building_name", "community_name", "latitude", "longitude"],
  },
  {
    title: "Parties",
    sub: "Add every owner and applicant named on the request.",
    keys: ["applicant_name", "ownership_name", "contact_role", "contact_name", "contact_number"],
  },
  {
    title: "Team",
    sub: "Who works on this job. These can be changed later on the Check List.",
    keys: ["valuer", "registered_valuer", "inspected_by", "peer_reviewer"],
  },
];

const WIDE = new Set<string>([]);

/** Fallback when /api/options/ has no document_type list. */
const DOC_TYPES = [
  { value: "bank_instruction", label: "Bank instruction" },
  { value: "title_deed", label: "Title Deed" },
  { value: "spa", label: "SPA" },
  { value: "initial_contract_of_sale", label: "Initial Contract of Sale" },
  { value: "site_plan", label: "Site Plan" },
  { value: "other", label: "Other" },
];
type InstructionDoc = { file: File; docType: string; caption: string };

const TITLE_NUMBERS = ["title_doc_property_no", "title_doc_plot_no", "title_doc_municipality_no", "title_doc_building_no"];
const ADDRESS_KEYS = ["unit_number", "building_name", "community_name"];
/** The identifying details asked for, by document type. Others: the property type only. */
const ID_FIELDS: Record<string, string[]> = {
  title_deed: ["title_deed_no", ...TITLE_NUMBERS, "property_category"],
  oqood: ["oqood_no", ...TITLE_NUMBERS, "property_category"],
  spa: [...ADDRESS_KEYS, "property_category"],
  site_plan: [...ADDRESS_KEYS, "property_category"],
  site_affection_plan: [...ADDRESS_KEYS, "property_category"],
  initial_contract_of_sale: [...ADDRESS_KEYS, "property_category"],
  sale_certificate: [...ADDRESS_KEYS, "property_category"],
};
const ADDRESS_TYPES = new Set(["spa", "site_plan", "site_affection_plan", "initial_contract_of_sale", "sale_certificate"]);

type LookupAvailability = { available: boolean; sources: string[]; message: string };
type LookupReply = {
  connected: boolean;
  matched: boolean;
  message: string;
  sources: { source: string; source_label: string; source_ref: string; pulled_at: string }[];
  fields: { key: string; tab: string; label: string; value: string | string[]; source: string; source_label: string; source_ref: string }[];
};
type FetchState = { status: "idle" | "fetching" | "done" | "failed"; rows: FetchedRow[]; sources: string[]; message: string | null };
const IDLE: FetchState = { status: "idle", rows: [], sources: [], message: null };

const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.every((x) => !String(x).trim()));
const asText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v ?? "")).trim();
const same = (a: unknown, b: unknown) => asText(a).toLowerCase() === asText(b).toLowerCase();

export function NewInstruction() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: tabs } = useFieldConfig();
  const { data: options } = useOptions();

  const [values, setValues] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The document that came with the instruction (the bank's request, a title
  // deed, an SPA...), with its type and a caption. Uploaded once the lead
  // exists; the inspector sees it under Documents received.
  const [doc, setDoc] = useState<InstructionDoc | null>(null);
  const [docTypeError, setDocTypeError] = useState<string | null>(null);
  const [fetchState, setFetchState] = useState<FetchState>(IDLE);
  const [fromFetch, setFromFetch] = useState<Record<string, unknown>>({});
  const fetchSeq = useRef(0);
  const fetchAbort = useRef<AbortController | null>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const docSection = useRef<HTMLDivElement>(null);
  const [createdId, setCreatedId] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // A missing or failing endpoint counts as "not available".
  const { data: lookup } = useQuery({
    queryKey: ["property-lookup"],
    queryFn: () => apiFetch<LookupAvailability>("/api/property-lookup/"),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const fetchAvailable = lookup?.available === true;

  const fields = new Map<string, FieldDef>();
  for (const tab of tabs ?? []) for (const f of tab.fields) fields.set(f.key, f);

  const canCreate = me?.authenticated ? Boolean(me.user.can_create_jobs ?? me.user.is_admin) : false;

  // Document types: the title documents first, then the rest.
  const titleDocValues = new Set((options?.title_doc_type ?? []).map((o) => String(o.value)));
  const allDocTypes = options?.document_type?.length
    ? options.document_type.map((o) => ({ value: String(o.value), label: o.label }))
    : DOC_TYPES;
  const titleFirst = (options?.title_doc_type ?? [])
    .map((o) => allDocTypes.find((d) => String(d.value) === String(o.value)))
    .filter((o): o is (typeof allDocTypes)[number] => Boolean(o));
  const docTypeOptions = [
    { value: "", label: "What is this document?" },
    ...titleFirst,
    ...allDocTypes.filter((d) => !titleFirst.includes(d)),
  ];

  const docType = doc?.docType ?? "";
  const idKeys = doc && docType ? (ID_FIELDS[docType] ?? ["property_category"]) : [];
  const fetchable = docType in ID_FIELDS;
  const has = (key: string) => asText(values[key]) !== "";
  const hasIds =
    docType === "title_deed" ? has("title_deed_no") || (has("title_doc_property_no") && has("title_doc_plot_no"))
      : docType === "oqood" ? has("oqood_no") || (has("title_doc_property_no") && has("title_doc_plot_no"))
        : ADDRESS_TYPES.has(docType) ? ADDRESS_KEYS.every(has)
          : false;

  // A field's configured default (the purpose) is what the form starts on.
  const valueOf = (field: FieldDef) => (field.key in values ? values[field.key] : (field.default ?? ""));
  // The purpose decides between a bank and a named client.
  const purposeField = fields.get("purpose");
  const context = { instructions: { purpose: purposeField ? valueOf(purposeField) : "mortgage_security" } };
  const shown = (field: FieldDef) => !field.visible_if || field.visible_if.field !== "instructions.purpose" || isFieldVisible(field, context);

  function set(key: string, value: unknown) {
    setValues((v) => withContactName(v, { ...v, [key]: value }));
    setErrors((e) => {
      const { [key]: _gone, ...rest } = e;
      void _gone;
      return rest;
    });
  }

  function cancelFetch() {
    fetchSeq.current += 1;
    fetchAbort.current?.abort();
    fetchAbort.current = null;
    setFetchState(IDLE);
  }
  useEffect(() => () => fetchAbort.current?.abort(), []);

  function resetFetch() {
    cancelFetch();
    setFromFetch({});
  }

  async function fetchData() {
    if (!doc || !fetchAvailable || !hasIds) return;
    const seq = ++fetchSeq.current;
    fetchAbort.current?.abort();
    const controller = new AbortController();
    fetchAbort.current = controller;
    setFetchState({ ...IDLE, status: "fetching" });

    const body: Record<string, string> = { doc_type: doc.docType };
    for (const key of ID_FIELDS[doc.docType].filter((k) => k !== "property_category")) {
      const text = asText(valuesRef.current[key]);
      if (text) body[key] = text;
    }
    try {
      const res = await apiFetch<LookupReply>("/api/property-lookup/", {
        method: "POST",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (seq !== fetchSeq.current) return;
      if (!res.connected) {
        setFetchState({ status: "done", rows: [], sources: [], message: res.message });
        return;
      }
      const formKeys = new Set([...SECTIONS.flatMap((s) => s.keys), ...idKeys]);
      const current = valuesRef.current;
      const categoryLabel = (v: unknown) =>
        options?.property_category?.find((o) => String(o.value) === String(v))?.label ?? asText(v);
      const shownValue = (key: string, v: unknown) => (key === "property_category" ? categoryLabel(v) : asText(v));
      const rows: FetchedRow[] = [];
      const found: Record<string, unknown> = {};
      for (const f of res.fields) {
        const label = f.label || fields.get(f.key)?.label || f.key;
        const base = { key: f.key, label, value: shownValue(f.key, f.value), source_label: f.source_label };
        if (!formKeys.has(f.key) || !fields.has(f.key)) {
          rows.push({ ...base, outcome: "lead_only" });
        } else if (isEmpty(current[f.key])) {
          rows.push({ ...base, outcome: "filled" });
          found[f.key] = f.value;
        } else if (same(current[f.key], f.value)) {
          rows.push({ ...base, outcome: "same" });
        } else {
          rows.push({ ...base, outcome: "kept", entered: shownValue(f.key, current[f.key]) });
        }
      }
      // Identifier-kind keys the form shows that came back empty.
      const returned = new Set(res.fields.map((f) => f.key));
      for (const key of idKeys) {
        if (returned.has(key) || !fields.has(key)) continue;
        rows.push({ key, label: fields.get(key)!.label, value: "", outcome: "missing" });
      }
      const filledKeys = Object.keys(found);
      if (filledKeys.length) {
        setValues((prev) => {
          const next = { ...prev };
          for (const k of filledKeys) if (isEmpty(prev[k])) next[k] = found[k];
          return withContactName(prev, next);
        });
        setFromFetch((prev) => ({ ...prev, ...found }));
      }
      setFetchState({
        status: "done",
        rows,
        sources: res.sources.map((s) => s.source_label),
        message: res.message || null,
      });
    } catch (err) {
      if (seq !== fetchSeq.current) return;
      if (err instanceof DOMException && err.name === "AbortError") {
        setFetchState(IDLE);
      } else if (err instanceof ApiError && err.status === 400) {
        setFetchState({ status: "failed", rows: [], sources: [], message: err.message });
      } else {
        setFetchState({ status: "failed", rows: [], sources: [], message: "Couldn't reach Property Monitor / Bayut. Fill the details in by hand." });
      }
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (doc && !doc.docType) {
      setDocTypeError("Say what this document is.");
      docSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setBusy(true);

    // Defaults the user never touched are sent too, so what they see is what is saved.
    const payload: Record<string, unknown> = {};
    const keys = new Set([...SECTIONS.flatMap((s) => s.keys), ...idKeys]);
    for (const key of keys) {
      const field = fields.get(key);
      if (!field || !shown(field)) continue;
      const value = valueOf(field);
      if (value !== "" && value !== null && value !== undefined) payload[key] = value;
    }
    if (doc && titleDocValues.has(doc.docType)) payload.title_doc_type = doc.docType;

    try {
      const created = await apiFetch<{ id: number }>("/api/jobs/", {
        method: "POST",
        body: JSON.stringify({ values: payload }),
      });
      if (doc) {
        const problem = await uploadDoc(created.id, doc);
        if (problem) {
          // The lead exists: don't create it twice. Say what didn't upload.
          setCreatedId(created.id);
          setFormError(`The instruction was created, but the document wasn't added: ${problem}`);
          setBusy(false);
          return;
        }
      }
      // Back to the dashboard, where the new job now shows, rather than
      // straight into its workspace.
      await Promise.all([qc.invalidateQueries({ queryKey: ["jobs"] }), qc.invalidateQueries({ queryKey: ["job-kpis"] })]);
      router.push("/jobs");
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && err.body?.errors) {
        setErrors(err.body.errors as Record<string, string>);
        setFormError("Some details need fixing. See the highlighted fields.");
      } else {
        setFormError(err instanceof ApiError ? err.message : "Couldn't reach the server. Try again.");
      }
      setBusy(false);
    }
  }

  async function uploadDoc(jobId: number, item: InstructionDoc): Promise<string | null> {
    const problems: string[] = [];
    const form = new FormData();
    form.append("files", item.file);
    form.append("doc_type", item.docType);
    if (item.caption.trim()) form.append("caption", item.caption.trim());
    try {
      const res = await apiFetch<{ rejected: { name: string; reason: string }[] }>(`/api/jobs/${jobId}/documents/`, {
        method: "POST",
        body: form,
      });
      res.rejected?.forEach((r) => problems.push(`${r.name}: ${r.reason}`));
    } catch (err) {
      const rejected = err instanceof ApiError && Array.isArray(err.body?.rejected)
        ? (err.body.rejected as { name: string; reason: string }[]).map((r) => `${r.name}: ${r.reason}`)
        : [];
      problems.push(...(rejected.length ? rejected : [`${item.file.name}: ${err instanceof ApiError ? err.message : "Couldn't reach the server."}`]));
    }
    return problems.length ? problems.join("; ") : null;
  }

  if (me && !canCreate) {
    return (
      <Shell>
        <div className="card" style={{ textAlign: "center", padding: "60px 24px" }}>
          <div style={{ fontSize: 17 }}>Only ops or an admin can create an instruction.</div>
          <div style={{ color: "var(--text-muted)", fontSize: 14, marginTop: 6 }}>
            <Link href="/jobs">Back to jobs</Link>
          </div>
        </div>
      </Shell>
    );
  }

  const renderField = (key: string, optional: boolean) => {
    const field = fields.get(key);
    if (!field || !shown(field)) return null;
    const starred = key === "bank" || key === "client_name" || key === "applicant_name";
    const fetched = key in fromFetch && same(values[key], fromFetch[key]);
    return (
      <F
        key={key}
        span={WIDE.has(key) ? 2 : undefined}
        optional={optional}
        badge={fetched ? "From PM / Bayut" : undefined}
        label={
          <>
            {field.label}
            {starred && <span style={{ color: "var(--text-accent)" }}> *</span>}
          </>
        }
        error={errors[key]}
        helper={field.help_text || undefined}
      >
        <FieldInput
          field={field}
          value={valueOf(field)}
          onChange={(v) => set(key, v)}
          options={options?.[field.options_key ?? ""] ?? []}
          users={options?.users ?? []}
          readOnly={false}
          invalid={Boolean(errors[key])}
        />
      </F>
    );
  };

  const needNote =
    docType === "title_deed" ? "Enter the Title Deed No. (or Property No. and Plot No.) to fetch data."
      : docType === "oqood" ? "Enter the Oqood No. (or Property No. and Plot No.) to fetch data."
        : "Enter the unit, building and community to fetch data.";

  return (
    <Shell>
      <PageHead title="New valuation instruction" tip="Open a job from a bank's or client's request.">
        <Link href="/jobs">
          <Button variant="outline">Cancel</Button>
        </Link>
      </PageHead>

      {formError && (
        <div style={{ marginBottom: 16, maxWidth: 880 }}>
          <Banner tone="red" icon="circle-alert">
            {formError}
          </Banner>
        </div>
      )}

      <form onSubmit={submit} className="ni-layout">
        <div className="ni-doc" ref={docSection}>
          <Section title="Instruction document" sub="Start here: upload the document that came with the request and say what it is. Optional: an instruction can be created without one.">
            <input ref={fileInput} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.heic,application/pdf,image/*"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) {
                  resetFetch();
                  setDoc({ file: picked, docType: "", caption: "" });
                  setDocTypeError(null);
                }
                e.target.value = "";
              }} />
            <div style={{ display: "grid", gap: 12 }}>
              {!doc ? (
                !createdId && (
                  <div>
                    <Button type="button" variant="outline" icon={<Icon name="upload" size={16} />} onClick={() => fileInput.current?.click()}>
                      Upload document
                    </Button>
                  </div>
                )
              ) : (
                <>
                  <div className="row" style={{ gap: 10, fontSize: 14 }}>
                    <Icon name="file-text" size={16} color="var(--text-muted)" />
                    <span className="one-line" style={{ flex: 1, minWidth: 0 }} title={doc.file.name}>{doc.file.name}</span>
                    <span style={{ color: "var(--text-muted)", fontSize: 13 }}>{(doc.file.size / 1024 / 1024).toFixed(1)} MB</span>
                    {!createdId && (
                      <>
                        <button type="button" className="linkbtn" onClick={() => fileInput.current?.click()}>Replace</button>
                        <button type="button" className="linkbtn" aria-label={`Remove ${doc.file.name}`}
                          onClick={() => { resetFetch(); setDoc(null); setDocTypeError(null); }}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10 }}>
                    <div>
                      <Select aria-label="Document type" value={doc.docType} options={docTypeOptions} disabled={Boolean(createdId)}
                        onChange={(e) => {
                          resetFetch();
                          setDoc({ ...doc, docType: e.target.value });
                          setDocTypeError(null);
                        }} />
                      {docTypeError && <div style={{ color: "var(--text-error)", fontSize: 13, marginTop: 4 }}>{docTypeError}</div>}
                    </div>
                    <Input placeholder="Caption (optional)" maxLength={255} value={doc.caption} disabled={Boolean(createdId)}
                      onChange={(e) => setDoc({ ...doc, caption: e.target.value })} />
                  </div>

                  {idKeys.length > 0 && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "18px 24px" }}>
                      {idKeys.map((key) => renderField(key, key !== "property_category"))}
                    </div>
                  )}

                  {fetchable && (
                    <div style={{ display: "grid", gap: 8 }}>
                      <div>
                        <Button type="button" variant="outline" icon={<Icon name="sparkles" size={16} />}
                          disabled={!fetchAvailable || !hasIds || fetchState.status === "fetching" || Boolean(createdId)}
                          onClick={() => void fetchData()}>
                          {fetchState.status === "idle" || fetchState.status === "fetching" ? "Fetch data" : "Fetch again"}
                        </Button>
                      </div>
                      {fetchState.status === "fetching" ? (
                        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                          Fetching… keep filling in the form; empty fields will be filled when it&apos;s done.{" "}
                          <button type="button" className="linkbtn" onClick={cancelFetch}>Cancel</button>
                        </div>
                      ) : (
                        <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                          {!fetchAvailable
                            ? "Available once Property Monitor and Bayut are connected."
                            : !hasIds
                              ? needNote
                              : "Looks the property up in Property Monitor and Bayut data. The document itself isn't read."}
                        </div>
                      )}
                      {fetchState.status !== "idle" && fetchState.status !== "fetching" && (
                        <FetchedRecord rows={fetchState.rows} sources={fetchState.sources} message={fetchState.message} />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </Section>
        </div>

        <aside className="ni-preview">
          <DocumentPreview file={doc?.file ?? null} onPick={() => fileInput.current?.click()} />
        </aside>

        <div className="ni-rest">
          {SECTIONS.map((section) => (
            <Section key={section.title} title={section.title} sub={section.sub}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "18px 24px" }}>
                {section.keys.filter((key) => !idKeys.includes(key)).map((key) => renderField(key, false))}
              </div>
            </Section>
          ))}

          <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}>
            {createdId ? (
              <Link href={`/jobs/${createdId}`}>
                <Button type="button" icon={<Icon name="arrow-right" size={18} />}>Open the lead</Button>
              </Link>
            ) : (
              <Button type="submit" disabled={busy} icon={<Icon name="check" size={18} />}>
                {busy ? "Creating…" : "Create instruction"}
              </Button>
            )}
          </div>
        </div>
      </form>
    </Shell>
  );
}

/** The first of a names field's entries ("A. Owner" of ["A. Owner", "B. Owner"]). */
function firstName(value: unknown): string {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/\n|,/);
  return String(list.find((n) => String(n).trim()) ?? "").trim();
}

/** The contact is the owner or the applicant: their name is the contact's,
 * kept in step while it hasn't been changed by hand. "Other": typed in. */
function withContactName(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const nameFor = (v: Record<string, unknown>) =>
    v.contact_role === "owner" ? firstName(v.ownership_name)
      : v.contact_role === "applicant" ? firstName(v.applicant_name)
        : "";
  const current = String(after.contact_name ?? "");
  const wasFilled = current === "" || current === nameFor(before);
  if (!wasFilled || after.contact_name !== before.contact_name) return after; // typed by hand
  return { ...after, contact_name: nameFor(after) || (after.contact_role === before.contact_role ? current : "") };
}
