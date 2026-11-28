import { Camera, Images } from "lucide-react";
import { MAX_IMAGE_BYTES } from "@curious-minds/shared";
import { useRef, type ChangeEvent } from "react";

export interface SampleDemoPhoto {
  id: "bicycle" | "sunflower" | "rocket" | "dinosaur";
  label: string;
  modeTag: "X-Ray" | "Doodle";
  prompt: string;
}

export const SAMPLE_DEMO_PHOTOS: readonly SampleDemoPhoto[] = [
  {
    id: "bicycle",
    label: "Bicycle",
    modeTag: "X-Ray",
    prompt: "How does a bicycle work?",
  },
  {
    id: "sunflower",
    label: "Sunflower",
    modeTag: "X-Ray",
    prompt: "How does a sunflower make food from sunlight?",
  },
  {
    id: "rocket",
    label: "Rocket Doodle",
    modeTag: "Doodle",
    prompt: "Make my rocket drawing blast off into space!",
  },
  {
    id: "dinosaur",
    label: "Dino Doodle",
    modeTag: "Doodle",
    prompt: "Bring my friendly dinosaur drawing to life!",
  },
] as const;

export interface CapturedPhotoPayload {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  base64: string;
  dataUrl: string;
  suggestedPrompt?: string;
}

export interface CameraCaptureProps {
  disabled: boolean;
  onCapture: (payload: CapturedPhotoPayload) => void;
  onError: (message: string) => void;
  variant?: "default" | "composer-button" | "samples-popover" | "samples-grid";
  onSampleSelected?: () => void;
}

function renderSamplePhotoDataUrl(id: SampleDemoPhoto["id"]): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  if (id === "bicycle") {
    // Sunny sky + road background
    ctx.fillStyle = "#e0f2fe";
    ctx.fillRect(0, 0, 512, 360);
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(0, 360, 512, 152);
    // Wheels
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 14;
    for (const cx of [145, 367]) {
      ctx.beginPath();
      ctx.arc(cx, 330, 74, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#94a3b8";
      ctx.beginPath();
      ctx.arc(cx, 330, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    // Red frame
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 12;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(145, 330);
    ctx.lineTo(240, 220);
    ctx.lineTo(350, 220);
    ctx.lineTo(250, 330);
    ctx.closePath();
    ctx.stroke();
    // Fork & handlebars
    ctx.beginPath();
    ctx.moveTo(367, 330);
    ctx.lineTo(340, 185);
    ctx.lineTo(382, 175);
    ctx.stroke();
    // Seat
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(215, 200);
    ctx.lineTo(265, 200);
    ctx.stroke();
    // Crank & chainring
    ctx.fillStyle = "#334155";
    ctx.beginPath();
    ctx.arc(250, 330, 22, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === "sunflower") {
    ctx.fillStyle = "#dbeafe";
    ctx.fillRect(0, 0, 512, 512);
    // Sun
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(430, 82, 42, 0, Math.PI * 2);
    ctx.fill();
    // Stem & leaves
    ctx.strokeStyle = "#16a34a";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(256, 250);
    ctx.lineTo(256, 470);
    ctx.stroke();
    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.ellipse(205, 365, 48, 22, -0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(308, 395, 48, 22, 0.45, 0, Math.PI * 2);
    ctx.fill();
    // Petals
    ctx.fillStyle = "#facc15";
    for (let i = 0; i < 16; i += 1) {
      const angle = (i * Math.PI * 2) / 16;
      ctx.save();
      ctx.translate(256, 205);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(0, -88, 22, 46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Center seed disk
    ctx.fillStyle = "#78350f";
    ctx.beginPath();
    ctx.arc(256, 205, 62, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === "rocket") {
    // Paper notebook background for Doodle-to-Alive mode
    ctx.fillStyle = "#fffbeb";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "#bfdbfe";
    ctx.lineWidth = 2;
    for (let y = 48; y < 512; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }
    // Crayon stars
    ctx.fillStyle = "#f59e0b";
    for (const [sx, sy] of [
      [95, 110],
      [410, 125],
      [115, 340],
      [420, 310],
    ]) {
      ctx.beginPath();
      ctx.arc(sx, sy, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    // Hand-drawn rocket body
    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(256, 80);
    ctx.quadraticCurveTo(335, 175, 320, 330);
    ctx.lineTo(192, 330);
    ctx.quadraticCurveTo(177, 175, 256, 80);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Nose cone & fins
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.moveTo(256, 80);
    ctx.lineTo(298, 150);
    ctx.lineTo(214, 150);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(192, 275);
    ctx.lineTo(138, 355);
    ctx.lineTo(196, 330);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(320, 275);
    ctx.lineTo(374, 355);
    ctx.lineTo(316, 330);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Window
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(256, 222, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Flame
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.moveTo(218, 335);
    ctx.lineTo(256, 445);
    ctx.lineTo(294, 335);
    ctx.closePath();
    ctx.fill();
  } else {
    // Sketchbook paper background for Dino doodle
    ctx.fillStyle = "#fefce8";
    ctx.fillRect(0, 0, 512, 512);
    // Friendly green dinosaur doodle
    ctx.fillStyle = "#4ade80";
    ctx.strokeStyle = "#14532d";
    ctx.lineWidth = 8;
    // Body
    ctx.beginPath();
    ctx.ellipse(255, 305, 115, 72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Neck & head
    ctx.beginPath();
    ctx.moveTo(315, 255);
    ctx.lineTo(340, 145);
    ctx.arc(370, 145, 42, Math.PI, 0);
    ctx.lineTo(375, 270);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Tail
    ctx.beginPath();
    ctx.moveTo(145, 310);
    ctx.lineTo(75, 275);
    ctx.lineTo(155, 345);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Legs
    ctx.fillRect(190, 360, 34, 72);
    ctx.strokeRect(190, 360, 34, 72);
    ctx.fillRect(285, 360, 34, 72);
    ctx.strokeRect(285, 360, 34, 72);
    // Eye & smile
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(382, 138, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(384, 156, 16, 0.2, Math.PI - 0.3);
    ctx.stroke();
    // Spikes
    ctx.fillStyle = "#facc15";
    for (const [bx, by] of [
      [185, 240],
      [230, 228],
      [278, 232],
    ]) {
      ctx.beginPath();
      ctx.moveTo(bx - 14, by + 16);
      ctx.lineTo(bx, by - 14);
      ctx.lineTo(bx + 14, by + 16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  return canvas.toDataURL("image/png");
}

export function CameraCapture({
  disabled,
  onCapture,
  onError,
  variant = "default",
  onSampleSelected,
}: CameraCaptureProps) {
  const popoverRef = useRef<HTMLDetailsElement | null>(null);

  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      onError("That photo is over 6 MB — please pick a smaller photo!");
      event.target.value = "";
      return;
    }

    const mimeType =
      file.type === "image/png" ||
      file.type === "image/webp" ||
      file.type === "image/jpeg"
        ? file.type
        : null;

    if (!mimeType) {
      onError("Please upload a JPEG, PNG, or WebP photo.");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) {
        return;
      }
      const commaIndex = dataUrl.indexOf(",");
      if (commaIndex === -1) {
        return;
      }
      onCapture({
        mimeType,
        base64: dataUrl.slice(commaIndex + 1),
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
    event.target.value = "";
  };

  const handleSampleClick = (sample: SampleDemoPhoto): void => {
    const dataUrl = renderSamplePhotoDataUrl(sample.id);
    if (!dataUrl) {
      onError("Could not generate sample demo photo on this device.");
      return;
    }
    const commaIndex = dataUrl.indexOf(",");
    if (commaIndex === -1) {
      return;
    }
    onCapture({
      mimeType: "image/png",
      base64: dataUrl.slice(commaIndex + 1),
      dataUrl,
      suggestedPrompt: sample.prompt,
    });
    if (popoverRef.current) {
      popoverRef.current.open = false;
    }
    onSampleSelected?.();
  };

  if (variant === "composer-button") {
    return (
      <label
        className={`btn-3d btn-3d-violet composer-cam-btn ${disabled ? "is-disabled" : ""}`}
        title="Snap or upload a photo"
        aria-label="Snap or upload a photo"
      >
        <Camera size={19} />
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          disabled={disabled}
          onChange={handleFileUpload}
        />
      </label>
    );
  }

  if (variant === "samples-popover") {
    return (
      <details ref={popoverRef} className="demo-photos-popover">
        <summary
          className={`btn-3d btn-3d-white composer-demos-btn ${disabled ? "is-disabled" : ""}`}
          title="Try a built-in demo photo (X-Ray or Doodle)"
        >
          <Images size={17} />
          <span>Demos</span>
        </summary>
        <div className="demo-photos-menu" role="menu" aria-label="Built-in demo sample photos">
          <div className="demo-menu-title">Try a Demo Photo</div>
          {SAMPLE_DEMO_PHOTOS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              className="demo-menu-item"
              disabled={disabled}
              onClick={() => handleSampleClick(sample)}
            >
              <span>{sample.label}</span>
              <span className={`sample-mode-tag tag-${sample.modeTag.toLowerCase()}`}>
                {sample.modeTag}
              </span>
            </button>
          ))}
        </div>
      </details>
    );
  }

  if (variant === "samples-grid") {
    return (
      <div className="drawer-samples-grid" aria-label="Built-in demo sample photos">
        {SAMPLE_DEMO_PHOTOS.map((sample) => (
          <button
            key={sample.id}
            type="button"
            className="drawer-sample-card"
            disabled={disabled}
            onClick={() => handleSampleClick(sample)}
          >
            <strong>{sample.label}</strong>
            <span className={`sample-mode-tag tag-${sample.modeTag.toLowerCase()}`}>
              {sample.modeTag}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="camera-capture">
      <label className={`upload-button ${disabled ? "is-disabled" : ""}`}>
        <span aria-hidden="true">📷</span>
        <span>Snap or Upload Photo</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          disabled={disabled}
          onChange={handleFileUpload}
        />
      </label>

      <div className="sample-photos-row" aria-label="Built-in demo sample photos">
        {SAMPLE_DEMO_PHOTOS.map((sample) => (
          <button
            key={sample.id}
            type="button"
            className="sample-photo-chip"
            disabled={disabled}
            onClick={() => handleSampleClick(sample)}
          >
            <span>{sample.label}</span>
            <span className={`sample-mode-tag tag-${sample.modeTag.toLowerCase()}`}>
              {sample.modeTag}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
