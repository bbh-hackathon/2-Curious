import {
  STAGE_POST_MESSAGE_SOURCE,
  StagePostMessageSchema,
  type StageBlueprint,
  type StagePostMessage,
} from "@curious-minds/shared";
import { useEffect, useState, type ReactNode } from "react";
import type { ExplorerPassportData } from "./stage/ExplorerPassport";
import { GamifiedStage, type DidYouKnowCard } from "./stage/GamifiedStage";

const QUICK_PROMPTS = [
  "How does a space rocket work?",
  "How does the food cycle work?",
  "How do day and night work?",
] as const;

export interface StageViewerProps {
  html: string | null;
  rawSvg: string | null;
  photoBase64: string | null;
  connected?: boolean;
  blueprint?: StageBlueprint | null;
  blueprintSource?: "gemini" | "fallback";
  blueprintModel?: string;
  isHydrating?: boolean;
  liveStatusMessage?: string | null;
  liveBuddyMessage?: string | null;
  muted?: boolean;
  isSpeaking?: boolean;
  onToggleMute?: () => void;
  onStageMessage?: (message: StagePostMessage) => void;
  onQuickPrompt?: (prompt: string) => void;
  composerSlot?: ReactNode;
  didYouKnowCards?: DidYouKnowCard[];
  externalPassportOpen?: boolean;
  onExternalPassportClose?: () => void;
  onPassportChange?: (passport: ExplorerPassportData) => void;
}

export function StageViewer({
  html,
  rawSvg,
  photoBase64,
  connected = true,
  blueprint = null,
  blueprintSource,
  blueprintModel,
  isHydrating = false,
  liveStatusMessage = null,
  liveBuddyMessage = null,
  muted,
  isSpeaking = false,
  onToggleMute,
  onStageMessage,
  onQuickPrompt,
  composerSlot,
  didYouKnowCards,
  externalPassportOpen,
  onExternalPassportClose,
  onPassportChange,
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
            <button type="button" onClick={() => setPreferHtmlIframe(true)}>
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
          muted={muted}
          isSpeaking={isSpeaking}
          onToggleMute={onToggleMute}
          onStageMessage={onStageMessage}
          composerSlot={composerSlot}
          didYouKnowCards={didYouKnowCards}
          externalPassportOpen={externalPassportOpen}
          onExternalPassportClose={onExternalPassportClose}
          onPassportChange={onPassportChange}
        />
      </div>
    );
  }

  // Optional sandboxed HTML5 iframe renderer (strict sandbox="allow-scripts" only)
  if (html) {
    return (
      <div className="stage-frame-wrapper">
        {rawSvg ? (
          <div className="stage-renderer-toggle">
            <button type="button" onClick={() => setPreferHtmlIframe(false)}>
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
        {composerSlot ? (
          <div className="stage-composer-dock">{composerSlot}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="stage-empty-shell">
      <div className="stage-empty">
        <div className="stage-empty-badge">Stage Ready</div>
        <h2>Snap a photo or ask a curious question!</h2>
        <p>
          Your talking, clickable vector playground and Spy X-Ray Scanner will
          appear right here.
        </p>
        {onQuickPrompt ? (
          <div className="quick-prompts">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="btn-3d btn-3d-white compact-btn"
                disabled={!connected}
                onClick={() => onQuickPrompt(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {composerSlot ? (
        <div className="stage-composer-dock">{composerSlot}</div>
      ) : null}
    </div>
  );
}
