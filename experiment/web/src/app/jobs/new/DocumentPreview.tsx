"use client";

/** The uploaded document, shown from the browser's own copy (an object URL).
 * Nothing is sent to the server for this. */

import { useEffect, useMemo } from "react";
import { Button, Icon } from "@/design-system";
import { PdfViewer } from "@/components/vp/PdfViewer";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export function DocumentPreview({ file, onPick }: { file: File | null; onPick: () => void }) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  if (!file) {
    return (
      <div className="ni-preview--empty">
        <Icon name="file-text" size={28} color="var(--text-muted)" />
        <div style={{ fontSize: 14, maxWidth: 320 }}>
          The uploaded document shows here, so you can follow it while you fill in the form.
        </div>
        <Button type="button" variant="outline" icon={<Icon name="upload" size={16} />} onClick={onPick}>
          Upload document
        </Button>
      </div>
    );
  }

  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const isImage = IMAGE_TYPES.has(file.type);

  if (url && isPdf) return <PdfViewer src={url} title={file.name} className="ni-preview-pdf" />;

  return (
    <>
      <div className="row" style={{ gap: 10, fontSize: 14, marginBottom: 8 }}>
        <span className="one-line" style={{ flex: 1, minWidth: 0 }} title={file.name}>{file.name}</span>
        {url && (
          <a href={url} target="_blank" rel="noreferrer">Open in new tab</a>
        )}
      </div>
      {!url ? null : isImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={file.name} className="ni-preview-frame" style={{ objectFit: "contain" }} />
      ) : (
        <div className="ni-preview--empty">
          This file type can&apos;t be previewed in the browser. It&apos;s still saved with the lead.
        </div>
      )}
    </>
  );
}
