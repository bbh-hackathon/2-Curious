import { useEffect, useRef, useState } from "react";
import { sfx } from "./lib";

interface Props {
  onShot: (photo: File) => void;
  onClose: () => void;
  onFail: () => void;
}

/** Live camera (laptop webcam or phone camera) with a "Take photo" button. */
export function CameraModal({ onShot, onClose, onFail }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [ready, setReady] = useState(false);
  const [cams, setCams] = useState(0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let alive = true;
    const start = async () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setReady(false);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => undefined);
        }
        setReady(true);
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (alive) setCams(devices.filter((d) => d.kind === "videoinput").length);
      } catch {
        if (alive) onFail();
      }
    };
    void start();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing]);

  // Stop the camera when the window closes.
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    // The preview is mirrored for the front camera; the photo is not.
    ctx.drawImage(v, 0, 0, c.width, c.height);
    setFlash(true);
    sfx("pop");
    c.toBlob(
      (blob) => {
        if (!blob) return;
        streamRef.current?.getTracks().forEach((t) => t.stop());
        onShot(new File([blob], "camera.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9,
    );
  };

  return (
    <div className="cam-backdrop" role="dialog" aria-label="Camera" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cam glass">
        <div className={`cam-view ${facing === "user" ? "mirror" : ""}`}>
          <video ref={videoRef} playsInline muted autoPlay />
          {!ready ? (
            <div className="cam-wait">
              <i className="spin" />
            </div>
          ) : null}
          {flash ? <div className="cam-flash" /> : null}
          <span className="cam-hint">Point the camera at something you want to explore</span>
        </div>
        <div className="cam-actions">
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="cam-shutter" onClick={snap} disabled={!ready} aria-label="Take photo" title="Take photo">
            <span />
          </button>
          {cams > 1 ? (
            <button className="btn" onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} aria-label="Switch camera">
              🔄
            </button>
          ) : (
            <span className="cam-spacer" />
          )}
        </div>
      </div>
    </div>
  );
}
