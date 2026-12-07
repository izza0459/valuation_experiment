"use client";

/**
 * View-only PDF viewer in our own look, in place of the browser's built-in
 * viewer. pdf.js draws each page in the browser; nothing is sent anywhere.
 * Toolbar: page n of N, zoom out / in, fit to width, open in a new tab.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/design-system";
import type { PDFDocumentProxy } from "pdfjs-dist";

type Pdfjs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<Pdfjs> | null = null;
/** Loaded on first use only (the legacy build also runs on older iPads). */
function loadPdfjs(): Promise<Pdfjs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
      const lib = m as unknown as Pdfjs;
      lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
      return lib;
    });
  }
  return pdfjsPromise;
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export function PdfViewer({ src, title, className }: { src: string; title: string; className?: string }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // 1 = fit to width; other values are multiples of that.
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);

  // Load the file (with the session cookie for API files).
  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDoc(null);
    setError(false);
    setCurrent(1);
    (async () => {
      try {
        const res = await fetch(src, { credentials: src.startsWith("blob:") ? "same-origin" : "include" });
        if (!res.ok) throw new Error(String(res.status));
        const data = new Uint8Array(await res.arrayBuffer());
        const lib = await loadPdfjs();
        loaded = await lib.getDocument({ data }).promise;
        if (cancelled) loaded.destroy();
        else setDoc(loaded);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      loaded?.destroy();
    };
  }, [src, attempt]);

  // Track the available width so pages fit it.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(0, el.clientWidth - 32));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  // The page most in view is the "current" one.
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    const pages = el.querySelectorAll<HTMLElement>("[data-page]");
    let n = 1;
    pages.forEach((p) => {
      if (p.offsetTop <= mid) n = Number(p.dataset.page);
    });
    setCurrent(n);
  }, []);

  const zoomIdx = ZOOMS.indexOf(zoom);
  const pageCount = doc?.numPages ?? 0;

  return (
    <div className={"pdfv" + (className ? " " + className : "")}>
      <div className="pdfv-bar" role="toolbar" aria-label={`${title} viewer`}>
        <span className="pdfv-info">
          <span className="pdfv-title one-line" title={title}>{title}</span>
          <span className="pdfv-pages num" aria-live="polite">
            {pageCount ? `Page ${current} of ${pageCount}` : error ? "Couldn't open" : "Loading…"}
          </span>
        </span>
        <span className="pdfv-tools">
          <button type="button" className="pdfv-btn" aria-label="Zoom out" disabled={!doc || zoomIdx <= 0}
            onClick={() => setZoom(ZOOMS[zoomIdx - 1])}>
            <Icon name="zoom-out" size={16} />
          </button>
          <button type="button" className="pdfv-zoom num" aria-label="Fit to width" title="Fit to width" disabled={!doc}
            onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="pdfv-btn" aria-label="Zoom in" disabled={!doc || zoomIdx >= ZOOMS.length - 1}
            onClick={() => setZoom(ZOOMS[zoomIdx + 1])}>
            <Icon name="zoom-in" size={16} />
          </button>
          <a className="pdfv-btn" href={src} target="_blank" rel="noopener noreferrer" aria-label="Open in a new tab" title="Open in a new tab">
            <Icon name="external-link" size={16} />
          </a>
        </span>
      </div>
      <div className="pdfv-scroll" ref={scroller} onScroll={onScroll}>
        {error ? (
          <div className="pdfv-msg">
            The document couldn&apos;t be shown.
            <button type="button" className="pdfv-retry" onClick={() => setAttempt((a) => a + 1)}>Retry</button>
          </div>
        ) : !doc || !width ? (
          <div className="pdfv-page skel" style={{ width: "100%", aspectRatio: "1 / 1.414" }} aria-busy="true" />
        ) : (
          Array.from({ length: pageCount }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} width={width * zoom} root={scroller} />
          ))
        )}
      </div>
    </div>
  );
}

/** One page: sized at once, drawn when it scrolls near the view. */
function PdfPage({ doc, n, width, root }: { doc: PDFDocumentProxy; n: number; width: number;
  root: React.RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(1.414);
  const [near, setNear] = useState(n <= 2);

  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true),
      { root: root.current, rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near, root]);

  useEffect(() => {
    if (!near) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(n);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (width / base.width) * dpr });
      // Draw off screen, then copy: the old drawing stays until the new one
      // is ready, and a cancelled draw never holds the visible canvas.
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      task = page.render({ canvas: off, viewport: vp });
      try {
        await task.promise;
      } catch {
        return;
      }
      const c = canvas.current;
      if (cancelled || !c) return;
      c.width = off.width;
      c.height = off.height;
      c.getContext("2d")?.drawImage(off, 0, 0);
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, n, width, near]);

  return (
    <div ref={box} className="pdfv-page" data-page={n} style={{ width, height: width * ratio }}>
      <canvas ref={canvas} aria-label={`Page ${n}`} role="img" />
    </div>
  );
}
