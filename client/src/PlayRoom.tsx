// /play: main's 5-layer gamified stage (X-ray, trace, quests, passport…),
// opened inside the kids app in a frame so its styles stay separate.
import type { StageBlueprint } from "@curious-minds/shared";
import { useEffect, useState } from "react";
import { GamifiedStage } from "./components/stage/GamifiedStage";

export interface PlayPayload {
  svg: string;
  photoBase64: string | null;
  blueprint: StageBlueprint | null;
  source?: "gemini" | "fallback";
  model?: string;
  title?: string;
}

declare global {
  interface Window {
    __cmPlay?: PlayPayload;
  }
}

function readPayload(): PlayPayload | null {
  try {
    if (window.parent !== window && window.parent.__cmPlay) return window.parent.__cmPlay;
  } catch {
    /* other origin */
  }
  try {
    const raw = sessionStorage.getItem("cm-play");
    return raw ? (JSON.parse(raw) as PlayPayload) : null;
  } catch {
    return null;
  }
}

export function PlayRoom() {
  const [p, setP] = useState<PlayPayload | null>(readPayload);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data?.type === "cm-play-update") setP(readPayload());
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  if (!p) {
    return (
      <div className="stage-empty">
        <h2>Explore something first</h2>
        <p>Open a picture in Curious Minds, then tap “Play games”.</p>
        <a className="btn-3d btn-3d-white compact-btn" href="/">Go to Curious Minds</a>
      </div>
    );
  }
  return (
    <div className="play-room" style={{ padding: 12, minHeight: "100vh" }}>
      <GamifiedStage
        rawSvg={p.svg}
        photoBase64={p.photoBase64}
        blueprint={p.blueprint}
        blueprintSource={p.source}
        blueprintModel={p.model}
        isHydrating={!p.blueprint}
      />
    </div>
  );
}
