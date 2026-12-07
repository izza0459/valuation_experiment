"use client";

/**
 * The Photos and Documents tabs (design brief S3, build-order step 5).
 *
 * Upload (several at once, by drag-and-drop or the file picker), caption, put
 * in order, leave out of the report, remove. What may be uploaded, who may
 * change what, and what the job still needs all come from the server; a
 * saved caption is based on the version the user was looking at, so if
 * someone else changed it first theirs stays and the screen shows it.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Dialog, Icon, Input, Select } from "@/design-system";
import { apiUrl } from "@/lib/api";
import {
  useMedia,
  useMediaActions,
  type ChangeOutcome,
  type MediaItem,
  type MediaKind,
  type Rejected,
} from "@/lib/media";
import { Banner } from "./ui";
import { WebcamCapture } from "./WebcamCapture";


const SLOTS = [
  { value: "general", label: "General photograph" },
  { value: "makani", label: "Makani number" },
  { value: "dewa", label: "DEWA number" },
];

const ACCEPT: Record<MediaKind, string> = {
  photos: ".jpg,.jpeg,.png,.heic,.heif,image/jpeg,image/png,image/heic,image/heif",
  documents: ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif",
};

const COPY = {
  photos: { noun: "photograph", empty: "No photographs yet.", drop: "Drop photographs here", pick: "Take or choose photographs" },
  documents: { noun: "document", empty: "No documents yet.", drop: "Drop documents here", pick: "Choose documents" },
};

type Notice = { tone: "green" | "red" | "amber"; text: string };

const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function MediaTab({ jobId, kind, readOnly = false }: { jobId: string; kind: MediaKind; readOnly?: boolean }) {
  const { data, isLoading, isError } = useMedia(jobId, kind);
  const actions = useMediaActions(jobId, kind);
  const copy = COPY[kind];

  const input = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  // A phone or tablet: the main button opens the camera and "drop files here" is hidden.
  const coarse = useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia("(pointer: coarse)");
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );
  // Desktop webcam (photos only); needs a browser that can open a camera.
  const [webcamOpen, setWebcamOpen] = useState(false);
  const canWebcam = useSyncExternalStore(
    () => () => undefined,
    () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia,
    () => false,
  );
  // Files waiting on the Makani/DEWA batch confirmation.
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);
  const [uploading, setUploading] = useState(false);
  // The photo being dragged, and the one it is over.
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [rejected, setRejected] = useState<Rejected[]>([]);
  const [slot, setSlot] = useState("general");
  const [docType, setDocType] = useState("title_deed");
  const [removing, setRemoving] = useState<MediaItem | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  if (isLoading) return <p style={{ margin: 0, color: "var(--text-muted)" }}>Loading…</p>;
  if (isError || !data) {
    return (
      <Banner tone="red" icon="circle-alert">
        Couldn&apos;t load the {kind}. Reload to try again.
      </Banner>
    );
  }

  const items = data.items;
  const canEdit = data.can_edit && !readOnly;
  const docTypes = data.doc_types;
  const typeLabel = (value?: string) => docTypes.find((t) => t.value === value)?.label ?? value ?? "";
  const summaryIds = new Set(
    kind === "photos"
      ? items
          .filter((p) => p.include_in_report && p.slot === "general")
          .slice(0, data.limits.exec_summary_photos)
          .map((p) => p.id)
      : [],
  );

  const outcome = (res: ChangeOutcome, done?: string) => {
    if (res.ok) {
      if (done) setNotice({ tone: "green", text: done });
    } else {
      setNotice({
        tone: res.conflict ? "amber" : "red",
        text: res.conflict ? `${res.message} The version now shown is the one that was saved first.` : res.message,
      });
    }
  };

  async function handleFiles(list: FileList | File[] | null, slotOverride?: string) {
    const files = Array.from(list ?? []);
    if (files.length === 0 || uploading || !canEdit) return;
    setUploading(true);
    setNotice(null);
    setRejected([]);
    const res = await actions.upload(files, kind === "photos" ? { slot: slotOverride ?? slot } : { doc_type: docType });
    setUploading(false);
    if (kind === "photos") setSlot("general");
    setRejected(res.rejected);
    if (res.created.length > 0) {
      const n = res.created.length;
      let text = `${n} ${copy.noun}${n === 1 ? "" : "s"} added.`;
      // A title deed fills the lead's empty fields from its text.
      if (res.deed) {
        text += !res.deed.read ? " The title deed couldn't be read: fill its details in by hand."
          : res.deed.filled.length ? ` Filled from the title deed: ${res.deed.filled.join(", ")}.`
            : " Read the title deed; its details were already filled in.";
        if (res.deed.different.length) text += ` The deed differs on: ${res.deed.different.join(", ")} (left as entered).`;
      }
      setNotice({ tone: res.deed && !res.deed.read ? "amber" : "green", text });
    } else if (res.error) {
      setNotice({ tone: "red", text: res.error });
    }
    if (input.current) input.current.value = "";
    if (libraryInput.current) libraryInput.current.value = "";
  }

  /** Asks first when a whole batch would be marked as the one Makani or DEWA photo. */
  function chooseFiles(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (kind === "photos" && (slot === "makani" || slot === "dewa") && files.length > 1) {
      setPendingFiles(files);
      return;
    }
    void handleFiles(files);
  }

  async function move(item: MediaItem, delta: -1 | 1) {
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(item.id);
    const to = from + delta;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    outcome(await actions.reorder(ids));
  }

  /** Drops the dragged photo where `target` is; the rest close up around it. */
  async function dropOn(target: MediaItem) {
    const from = dragId;
    setDragId(null);
    setOverId(null);
    if (from === null || from === target.id) return;
    const ids = items.map((i) => i.id).filter((id) => id !== from);
    ids.splice(ids.indexOf(target.id) + (items.findIndex((i) => i.id === from) < items.findIndex((i) => i.id === target.id) ? 1 : 0), 0, from);
    outcome(await actions.reorder(ids));
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    const res = await actions.remove(removing);
    setRemoveBusy(false);
    setRemoving(null);
    outcome(res, `${removing.original_name || `The ${copy.noun}`} was removed.`);
  }

  const itemProps = (item: MediaItem, index: number) => ({
    item,
    index,
    count: items.length,
    canEdit,
    onMove: (delta: -1 | 1) => void move(item, delta),
    onChange: async (changes: Record<string, unknown>) => {
      const res = await actions.change(item, changes);
      outcome(res);
      return res.ok;
    },
    onRemove: () => setRemoving(item),
  });

  return (
    <div>
      {!canEdit && data.read_only_reason && (
        <Banner tone="blue" icon="lock">
          {data.read_only_reason}
        </Banner>
      )}

      {!readOnly && data.needs.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 6 }}>THIS JOB NEEDS</div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
            {data.needs.map((need) => (
              <li key={need.label} className="row" style={{ gap: 8, fontSize: 14, alignItems: "flex-start" }}>
                <Icon
                  name={need.met ? "check" : "circle-alert"}
                  size={16}
                  color={need.met ? "var(--green-600)" : "var(--amber-600)"}
                  style={{ marginTop: 3 }}
                />
                <span style={{ color: need.met ? "var(--text-secondary)" : "var(--text-primary)" }}>{need.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {notice && (
        <Banner tone={notice.tone} icon={notice.tone === "green" ? "check" : "circle-alert"}>
          {notice.text}
        </Banner>
      )}

      {rejected.length > 0 && (
        <Banner tone="amber" icon="triangle-alert">
          <b style={{ fontWeight: 500 }}>
            {rejected.length === 1 ? "1 file wasn't added:" : `${rejected.length} files weren't added:`}
          </b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {rejected.map((r, i) => (
              <li key={`${r.name}-${i}`}>
                <b style={{ fontWeight: 500 }}>{r.name}</b>: {r.reason}
              </li>
            ))}
          </ul>
        </Banner>
      )}

      {canEdit && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            chooseFiles(e.dataTransfer.files);
          }}
          style={{
            border: "1.5px dashed " + (dragging ? "var(--border-focus)" : "var(--border-default)"),
            background: dragging ? "var(--surface-accent)" : "var(--surface-subtle)",
            borderRadius: 12,
            padding: "20px 16px",
            marginBottom: 18,
            textAlign: "center",
          }}
        >
          <Icon name="upload" size={24} color="var(--text-muted)" />
          <div style={{ fontSize: 15, margin: "6px 0 2px" }}>{uploading ? "Uploading…" : coarse ? `Add ${copy.noun}s` : copy.drop}</div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 12 }}>
            {data.limits.accepts} · up to {data.limits.max_file_mb} MB each · {data.limits.files_per_upload} at a time ·{" "}
            {items.length} of {data.limits.max_items} added
          </div>
          <div className="row" style={{ justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ width: 220, textAlign: "left" }}>
              {kind === "photos" ? (
                <Select value={slot} options={SLOTS} onChange={(e) => setSlot(e.target.value)} aria-label="Photograph type" style={{ minHeight: 44 }} />
              ) : (
                <Select
                  value={docType}
                  options={docTypes}
                  onChange={(e) => setDocType(e.target.value)}
                  aria-label="Document type"
                  style={{ minHeight: 44 }}
                />
              )}
            </div>
            <Button disabled={uploading} onClick={() => input.current?.click()} style={{ minHeight: 44 }}>
              {copy.pick}
            </Button>
            {kind === "photos" && !coarse && canWebcam && (
              <Button variant="outline" disabled={uploading} onClick={() => setWebcamOpen(true)} style={{ minHeight: 44 }}>
                Take photo with camera
              </Button>
            )}
            {kind === "photos" && coarse && (
              <Button variant="outline" disabled={uploading} onClick={() => libraryInput.current?.click()} style={{ minHeight: 44 }}>
                Choose from library
              </Button>
            )}
          </div>
          {!coarse && <div style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 10 }}>or drop files here</div>}
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={ACCEPT[kind]}
            {...(kind === "photos" && coarse ? { capture: "environment" as const } : {})}
            onChange={(e) => chooseFiles(e.target.files)}
          />
          {kind === "photos" && (
            <input
              ref={libraryInput}
              type="file"
              multiple
              hidden
              accept={ACCEPT[kind]}
              onChange={(e) => chooseFiles(e.target.files)}
            />
          )}
        </div>
      )}

      {items.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 15 }}>{copy.empty}</p>
      ) : kind === "photos" ? (
        <>
          {canEdit && items.length > 1 && (
            <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--text-muted)" }}>
              Drag a photo to change the order. The first general photos are the report&apos;s summary photos.
            </p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(230px,1fr))", gap: 16 }}>
            {items.map((item, index) => (
              // Drag and drop to reorder (in place of the arrow buttons).
              <div
                key={item.id}
                draggable={canEdit}
                onDragStart={(e) => {
                  setDragId(item.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (dragId === null || dragId === item.id) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setOverId(item.id);
                }}
                onDragLeave={() => setOverId((id) => (id === item.id ? null : id))}
                onDrop={(e) => {
                  e.preventDefault();
                  void dropOn(item);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                style={{
                  borderRadius: 12,
                  cursor: canEdit ? "grab" : undefined,
                  opacity: dragId === item.id ? 0.4 : 1,
                  outline: overId === item.id ? "2px dashed var(--action-primary)" : undefined,
                  outlineOffset: 3,
                }}
              >
                <PhotoCard {...itemProps(item, index)} summaryNumber={summaryNumber(item, items, summaryIds)} />
              </div>
            ))}
          </div>
        </>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {items.map((item, index) => (
            <DocumentRow key={item.id} {...itemProps(item, index)} docTypes={docTypes} typeLabel={typeLabel(item.doc_type)} />
          ))}
        </div>
      )}

      {kind === "photos" && (
        <WebcamCapture open={webcamOpen} onClose={() => setWebcamOpen(false)} onDone={(files) => chooseFiles(files)} />
      )}

      <Dialog
        open={pendingFiles !== null}
        title={`Mark all ${pendingFiles?.length ?? 0} as ${SLOTS.find((x) => x.value === slot)?.label ?? slot}?`}
        subtitle="Usually only one photo shows the plate."
        onClose={() => {
          setPendingFiles(null);
          if (input.current) input.current.value = "";
          if (libraryInput.current) libraryInput.current.value = "";
        }}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                const f = pendingFiles;
                setPendingFiles(null);
                if (f) void handleFiles(f, "general");
              }}
            >
              Upload as General
            </Button>
            <Button
              onClick={() => {
                const f = pendingFiles;
                setPendingFiles(null);
                if (f) void handleFiles(f);
              }}
            >
              Mark all {pendingFiles?.length ?? 0}
            </Button>
          </>
        }
      />

      <Dialog
        open={removing !== null}
        title={`Remove this ${copy.noun}?`}
        subtitle="It will no longer appear on the job or in the report. The change is recorded in the job's history."
        onClose={() => setRemoving(null)}
        actions={
          <>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button disabled={removeBusy} onClick={() => void confirmRemove()}>
              {removeBusy ? "Removing…" : "Remove"}
            </Button>
          </>
        }
      >
        {removing && <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>{removing.original_name}</div>}
      </Dialog>
    </div>
  );
}

function summaryNumber(item: MediaItem, items: MediaItem[], summaryIds: Set<number>): number | null {
  if (!summaryIds.has(item.id)) return null;
  return items.filter((p) => summaryIds.has(p.id)).findIndex((p) => p.id === item.id) + 1;
}

type RowProps = {
  item: MediaItem;
  index: number;
  count: number;
  canEdit: boolean;
  onMove: (delta: -1 | 1) => void;
  onChange: (changes: Record<string, unknown>) => Promise<boolean>;
  onRemove: () => void;
};

type CaptionState = "idle" | "saving" | "saved" | "failed";

/** A caption box that saves 800ms after typing stops and when the user leaves
 * it, and follows the server when the saved version changes underneath it. */
function useCaption(item: MediaItem, onChange: (changes: Record<string, unknown>) => Promise<boolean>) {
  const [draft, setDraftState] = useState(item.caption);
  const [seen, setSeen] = useState(item.edit_version);
  const [status, setStatus] = useState<CaptionState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(item.caption);
  const saved = useRef(item.caption);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  if (seen !== item.edit_version) {
    setSeen(item.edit_version);
    setDraftState(item.caption);
  }
  // A server version change, or leaving the page, drops any pending save.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    latest.current = item.caption;
    saved.current = item.caption;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.edit_version]);
  useEffect(() => clear, []);

  const save = async () => {
    clear();
    const text = latest.current;
    if (text.trim() === saved.current) return;
    setStatus("saving");
    const ok = await onChange({ caption: text });
    if (ok) saved.current = text.trim();
    setStatus(ok ? "saved" : "failed");
  };
  const setDraft = (text: string) => {
    setDraftState(text);
    latest.current = text;
    setStatus("idle");
    clear();
    timer.current = setTimeout(() => void save(), 800);
  };
  return { draft, setDraft, save, status };
}

function CaptionStatus({ status, retry }: { status: CaptionState; retry: () => void }) {
  return (
    <div aria-live="polite" style={{ fontSize: 12, color: status === "failed" ? "var(--text-error)" : "var(--text-muted)", minHeight: 16 }}>
      {status === "saving" && "Saving…"}
      {status === "saved" && "Saved"}
      {status === "failed" && (
        <>
          Couldn&apos;t save{" "}
          <button
            type="button"
            onClick={retry}
            style={{ border: 0, background: "none", padding: "0 8px", minHeight: 44, color: "var(--text-accent)", cursor: "pointer", font: "inherit", textDecoration: "underline" }}
          >
            Retry
          </button>
        </>
      )}
    </div>
  );
}

const iconButton = {
  border: "1px solid var(--border-default)",
  background: "var(--surface-card)",
  borderRadius: 6,
  width: 44,
  height: 44,
  display: "grid",
  placeItems: "center",
  cursor: "pointer",
  padding: 0,
} as const;

function PhotoCard({ item, index, canEdit, onChange, onRemove, summaryNumber }: RowProps & { summaryNumber: number | null }) {
  const { draft: caption, setDraft: setCaption, save: saveCaption, status } = useCaption(item, onChange);
  const slotLabel = SLOTS.find((s) => s.value === item.slot)?.label;

  return (
    <div className="card" style={{ padding: 0, overflow: "hidden", opacity: item.include_in_report ? 1 : 0.65 }}>
      <a href={apiUrl(item.url)} target="_blank" rel="noopener noreferrer" title="Open full size" style={{ display: "block", position: "relative" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={apiUrl(item.thumb_url)}
          alt={item.caption || item.original_name}
          loading="lazy"
          style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "cover", background: "var(--surface-subtle)" }}
        />
        <span style={badge("rgba(0,0,0,0.6)", { left: 8 })}>{index + 1}</span>
        {summaryNumber && <span style={badge("var(--action-primary)", { right: 8 })}>Summary photo {summaryNumber}</span>}
        {item.slot !== "general" && !summaryNumber && <span style={badge("var(--blue-600)", { right: 8 })}>{slotLabel}</span>}
      </a>
      <div style={{ padding: 12, display: "grid", gap: 8 }}>
        <Input
          value={caption}
          placeholder="Caption"
          maxLength={255}
          disabled={!canEdit}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => void saveCaption()}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          style={{ height: 44, fontSize: 14 }}
        />
        <CaptionStatus status={status} retry={() => void saveCaption()} />
        {canEdit && (
          <Select
            value={item.slot ?? "general"}
            options={SLOTS}
            onChange={(e) => void onChange({ slot: e.target.value })}
            aria-label="Photograph type"
            style={{ fontSize: 14, minHeight: 44 }}
          />
        )}
        <label className="row" style={{ gap: 8, fontSize: 13, color: "var(--text-secondary)" }}>
          <input
            type="checkbox"
            checked={item.include_in_report}
            disabled={!canEdit}
            onChange={(e) => void onChange({ include_in_report: e.target.checked })}
          />
          Include in report
        </label>
        {canEdit && (
          <div style={{ borderTop: "1px solid var(--border-default)", paddingTop: 8 }}>
            <Button variant="outline" size="sm" icon={<Icon name="trash-2" size={16} />} onClick={onRemove} style={{ minHeight: 44, color: "var(--text-error)" }}>
              Remove
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function badge(background: string, side: { left?: number; right?: number }): React.CSSProperties {
  return {
    position: "absolute",
    top: 8,
    ...side,
    background,
    color: "#fff",
    fontSize: 12,
    lineHeight: "20px",
    padding: "0 8px",
    borderRadius: 12,
  };
}

function DocumentRow({
  item,
  index,
  count,
  canEdit,
  onMove,
  onChange,
  onRemove,
  docTypes,
  typeLabel,
}: RowProps & { docTypes: { value: string; label: string }[]; typeLabel: string }) {
  const { draft: caption, setDraft: setCaption, save: saveCaption, status } = useCaption(item, onChange);

  return (
    <div className="card row" style={{ gap: 16, padding: 12, alignItems: "flex-start", opacity: item.include_in_report ? 1 : 0.65 }}>
      <a href={apiUrl(item.url)} target="_blank" rel="noopener noreferrer" title="Open" style={{ flexShrink: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={apiUrl(item.thumb_url)}
          alt={typeLabel}
          loading="lazy"
          style={{ display: "block", width: 84, height: 112, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border-default)", background: "var(--surface-subtle)" }}
        />
      </a>
      <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 8 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{index + 1}</span>
          <div style={{ width: 220 }}>
            {canEdit ? (
              <Select
                value={item.doc_type ?? "other"}
                options={docTypes}
                onChange={(e) => void onChange({ doc_type: e.target.value })}
                aria-label="Document type"
                style={{ fontSize: 14 }}
              />
            ) : (
              <b style={{ fontWeight: 500 }}>{typeLabel}</b>
            )}
          </div>
        </div>
        <Input
          value={caption}
          placeholder="Caption (optional)"
          maxLength={255}
          disabled={!canEdit}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => void saveCaption()}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          style={{ height: 44, fontSize: 14 }}
        />
        <CaptionStatus status={status} retry={() => void saveCaption()} />
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <label className="row" style={{ gap: 8, fontSize: 13, color: "var(--text-secondary)" }}>
            <input
              type="checkbox"
              checked={item.include_in_report}
              disabled={!canEdit}
              onChange={(e) => void onChange({ include_in_report: e.target.checked })}
            />
            Include in report
          </label>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }} title={item.original_name}>
            {item.original_name} · {item.is_pdf ? `PDF, ${item.page_count} page${item.page_count === 1 ? "" : "s"}` : "Image"} ·{" "}
            {sizeText(item.size_bytes)}
          </span>
        </div>
      </div>
      {canEdit && (
        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
          <button type="button" aria-label="Move up" title="Move up" disabled={index === 0} onClick={() => onMove(-1)} style={{ ...iconButton, opacity: index === 0 ? 0.4 : 1 }}>
            <Icon name="arrow-up" size={16} />
          </button>
          <button type="button" aria-label="Move down" title="Move down" disabled={index === count - 1} onClick={() => onMove(1)} style={{ ...iconButton, opacity: index === count - 1 ? 0.4 : 1 }}>
            <Icon name="arrow-down" size={16} />
          </button>
          <button type="button" aria-label="Remove" title="Remove" onClick={onRemove} style={iconButton}>
            <Icon name="trash-2" size={16} color="var(--text-error)" />
          </button>
        </div>
      )}
    </div>
  );
}
