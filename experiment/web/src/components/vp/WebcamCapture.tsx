"use client";

/**
 * Live webcam capture for the Photos tab on desktop. Photos taken here are
 * queued and handed to the normal upload path when the dialog is finished, so
 * the batch type and the Makani/DEWA confirmation apply as for chosen files.
 * Nothing leaves the browser except through that upload.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@/design-system";

const BLOCKED = "Camera access was blocked. Allow it in the browser's site settings, or choose files instead.";

const pad = (n: number) => String(n).padStart(2, "0");
function fileName(d = new Date()) {
  return `camera-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
}

export function WebcamCapture({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  /** The photos taken, when the dialog is finished. */
  onDone: (files: File[]) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [still, setStill] = useState(false);
  const [queued, setQueued] = useState<File[]>([]);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  // Start (or switch) the camera while the dialog is open and no still is shown.
  useEffect(() => {
    if (!open || still) return;
    let cancelled = false;
    // Drop a stale "blocked" message so a retry after changing the permission shows cleanly.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    (async () => {
      try {
        const constraints: MediaStreamConstraints = {
          video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" },
          audio: false,
        };
        const s = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stop();
        stream.current = s;
        setError(null);
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) setDevices(all.filter((d) => d.kind === "videoinput"));
      } catch {
        if (!cancelled) setError(BLOCKED);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, still, deviceId, stop]);

  // Every track stops when the dialog closes or the component goes away.
  useEffect(() => {
    if (!open) stop();
  }, [open, stop]);
  useEffect(() => stop, [stop]);

  function capture() {
    const v = video.current;
    const c = canvas.current;
    if (!v || !c || !v.videoWidth) return;
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    setStill(true);
    stop();
  }

  function usePhoto() {
    canvas.current?.toBlob(
      (blob) => {
        if (blob) setQueued((q) => [...q, new File([blob], fileName(), { type: "image/jpeg" })]);
        setStill(false);
      },
      "image/jpeg",
      0.9,
    );
  }

  function finish() {
    const files = queued;
    setQueued([]);
    setStill(false);
    stop();
    onClose();
    if (files.length) onDone(files);
  }

  return (
    <Dialog
      open={open}
      title="Take photographs with the camera"
      subtitle={queued.length ? `${queued.length} photograph${queued.length === 1 ? "" : "s"} ready to add.` : undefined}
      onClose={finish}
      actions={
        <>
          {still ? (
            <>
              <Button variant="outline" onClick={() => setStill(false)}>
                Retake
              </Button>
              <Button onClick={usePhoto}>Use photo</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={finish}>
                {queued.length ? `Add ${queued.length} and close` : "Close"}
              </Button>
              <Button disabled={!!error} onClick={capture}>
                Capture
              </Button>
            </>
          )}
        </>
      }
    >
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 14, color: "var(--text-error)" }}>
          {error}
        </p>
      )}
      {/* Always mounted, so a stream that starts after an earlier block can attach to it. */}
      {(
        <div style={{ display: error ? "none" : "grid", gap: 10 }}>
          {devices.length > 1 && !still && (
            <select
              aria-label="Camera"
              value={deviceId || devices[0]?.deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              style={{ minHeight: 44, fontSize: 14 }}
            >
              {devices.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          )}
          <video ref={video} muted playsInline style={{ width: "100%", borderRadius: 8, background: "#000", display: still ? "none" : "block" }} />
          <canvas ref={canvas} style={{ width: "100%", borderRadius: 8, display: still ? "block" : "none" }} />
        </div>
      )}
    </Dialog>
  );
}
