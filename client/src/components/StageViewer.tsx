import {
  STAGE_POST_MESSAGE_SOURCE,
  StagePostMessageSchema,
  type StagePostMessage,
} from "@curious-minds/shared";
import DOMPurify from "dompurify";
import { useEffect, useMemo, useState } from "react";

export interface StageViewerProps {
  html: string | null;
  rawSvg: string | null;
  photoBase64: string | null;
  connected: boolean;
  onStageMessage?: (message: StagePostMessage) => void;
  onQuickPrompt?: (prompt: string) => void;
}

const STARTER_PROMPTS = [
  { label: "Bicycle", prompt: "How does a bicycle work?" },
  { label: "Rocket", prompt: "How does a space rocket blast off?" },
  { label: "Flower", prompt: "How does a flower make food from sunlight?" },
] as const;

export function StageViewer({
  html,
  rawSvg,
  photoBase64,
  connected,
  onStageMessage,
  onQuickPrompt,
}: StageViewerProps) {
  const [xrayOpacity, setXrayOpacity] = useState<number>(0.5);

  useEffect(() => {
    const handleMessage = (event: MessageEvent<unknown>): void => {
      const data = event.data;
      if (
        typeof data !== "object" ||
        data === null ||
        !("source" in data) ||
        (data as { source?: unknown }).source !== STAGE_POST_MESSAGE_SOURCE
      ) {
        return;
      }

      const parsed = StagePostMessageSchema.safeParse(data);
      if (parsed.success) {
        onStageMessage?.(parsed.data);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [onStageMessage]);

  const sanitizedSvg = useMemo(() => {
    if (!rawSvg) {
      return null;
    }
    return DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject"],
      FORBID_ATTR: ["onload", "onerror", "onclick"],
    });
  }, [rawSvg]);

  if (html) {
    return (
      <div className="stage-frame-wrapper">
        <iframe
          className="stage-iframe"
          title="Curious Minds Interactive Stage"
          sandbox="allow-scripts"
          srcDoc={html}
        />
      </div>
    );
  }

  if (sanitizedSvg) {
    return (
      <div className="stage-svg-fallback">
        <div className="stage-svg-stack">
          {photoBase64 ? (
            <img
              className="stage-xray-photo"
              src={`data:image/png;base64,${photoBase64}`}
              alt="X-Ray photorealistic layer"
              style={{ opacity: 1 - xrayOpacity }}
            />
          ) : null}
          <div
            className="stage-svg-layer"
            style={{ opacity: photoBase64 ? xrayOpacity : 1 }}
            dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
          />
        </div>
        {photoBase64 ? (
          <label className="xray-slider-control">
            <span className="xray-slider-end">Photo</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={xrayOpacity}
              aria-label="Magic X-Ray Slider"
              onChange={(event) => setXrayOpacity(Number(event.target.value))}
            />
            <span className="xray-slider-end">X-Ray</span>
          </label>
        ) : null}
      </div>
    );
  }

  return (
    <div className="stage-empty">
      <div className="stage-empty-badge">Interactive Stage</div>
      <h2>Snap a photo or ask a curious question!</h2>
      <p>
        Your talking, clickable HTML5 vector toy and Magic X-Ray view will
        appear right here.
      </p>
      {onQuickPrompt ? (
        <div className="starter-chips" aria-label="Try a starter question">
          {STARTER_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="starter-chip"
              disabled={!connected}
              onClick={() => onQuickPrompt(item.prompt)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
