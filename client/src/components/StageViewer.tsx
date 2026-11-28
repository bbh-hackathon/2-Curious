import {
  STAGE_POST_MESSAGE_SOURCE,
  StagePostMessageSchema,
  type StageBlueprint,
  type StagePostMessage,
} from "@curious-minds/shared";
import { useEffect, useState } from "react";
import { GamifiedStage } from "./stage/GamifiedStage";

export interface StageViewerProps {
  html: string | null;
  rawSvg: string | null;
  photoBase64: string | null;
  blueprint?: StageBlueprint | null;
  blueprintSource?: "gemini" | "fallback";
  blueprintModel?: string;
  isHydrating?: boolean;
  liveStatusMessage?: string | null;
  liveBuddyMessage?: string | null;
  onStageMessage?: (message: StagePostMessage) => void;
}

export function StageViewer({
  html,
  rawSvg,
  photoBase64,
  blueprint = null,
  blueprintSource,
  blueprintModel,
  isHydrating = false,
  liveStatusMessage = null,
  liveBuddyMessage = null,
  onStageMessage,
}: StageViewerProps) {
  const [preferHtmlIframe, setPreferHtmlIframe] = useState<boolean>(false);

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

  // Primary experience: Non-Destructive 5-Layer Gamified Stage over untouched F13 SVG
  if (rawSvg && (!html || !preferHtmlIframe)) {
    return (
      <div className="stage-shell-wrapper">
        {html ? (
          <div className="stage-renderer-toggle">
            <button
              type="button"
              className="active"
              onClick={() => setPreferHtmlIframe(false)}
            >
              Gamified Stage
            </button>
            <button
              type="button"
              onClick={() => setPreferHtmlIframe(true)}
            >
              Raw HTML5 Iframe
            </button>
          </div>
        ) : null}
        <GamifiedStage
          rawSvg={rawSvg}
          photoBase64={photoBase64}
          blueprint={blueprint}
          blueprintSource={blueprintSource}
          blueprintModel={blueprintModel}
          isHydrating={isHydrating}
          liveStatusMessage={liveStatusMessage}
          liveBuddyMessage={liveBuddyMessage}
          onStageMessage={onStageMessage}
        />
      </div>
    );
  }

  // Legacy/Optional sandboxed HTML5 iframe renderer (strict sandbox="allow-scripts" only)
  if (html) {
    return (
      <div className="stage-frame-wrapper">
        {rawSvg ? (
          <div className="stage-renderer-toggle">
            <button
              type="button"
              onClick={() => setPreferHtmlIframe(false)}
            >
              Gamified Stage
            </button>
            <button
              type="button"
              className="active"
              onClick={() => setPreferHtmlIframe(true)}
            >
              Raw HTML5 Iframe
            </button>
          </div>
        ) : null}
        <iframe
          className="stage-iframe"
          title="Curious Minds Interactive Stage"
          sandbox="allow-scripts"
          srcDoc={html}
        />
      </div>
    );
  }

  return (
    <div className="stage-empty">
      <div className="stage-empty-badge">Stage Ready</div>
      <h2>Snap a photo or test an F13 SVG sample!</h2>
      <p>
        Pick a sample F13 illustration on the left (or drop your own{" "}
        <code>.svg</code> file) to preview the non-destructive gamified stage,
        Magic X-Ray Flashlight, Story Tour, Mystery Quiz, and Trace Studio.
      </p>
    </div>
  );
}
