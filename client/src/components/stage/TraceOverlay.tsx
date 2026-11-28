import { getStroke } from "perfect-freehand";
import { useRef, useState, type PointerEvent } from "react";

export interface TraceStroke {
  id: number;
  color: string;
  size: number;
  points: [number, number, number][];
}

export interface StageStickerStamp {
  id: number;
  emoji: string;
  xPct: number;
  yPct: number;
  rotation: number;
}

export interface TraceOverlayProps {
  viewBox: string;
  active: boolean;
  toolMode: "brush" | "sticker";
  strokes: TraceStroke[];
  stickers: StageStickerStamp[];
  color: string;
  rainbowMode: boolean;
  brushSize: number;
  selectedSticker: string;
  onAddStroke: (stroke: TraceStroke) => void;
  onAddSticker: (stamp: StageStickerStamp) => void;
}

const RAINBOW_HUES = [
  "#ff4d6d",
  "#ff9f1c",
  "#facc15",
  "#10b981",
  "#0ea5e9",
  "#8b5cf6",
  "#ec4899",
] as const;

function getSvgPathFromStroke(stroke: number[][]): string {
  if (stroke.length === 0) {
    return "";
  }
  const d: (string | number)[] = ["M", stroke[0]![0]!, stroke[0]![1]!, "Q"];
  for (let i = 0; i < stroke.length; i++) {
    const [x0, y0] = stroke[i]!;
    const [x1, y1] = stroke[(i + 1) % stroke.length]!;
    d.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  d.push("Z");
  return d.join(" ");
}

/**
 * Non-destructive crayon/rainbow brush (`perfect-freehand`) + Sticker Stamper
 * on Layer 4. Never touches a single byte of F13's immutable SVG.
 */
export function TraceOverlay({
  viewBox,
  active,
  toolMode,
  strokes,
  stickers,
  color,
  rainbowMode,
  brushSize,
  selectedSticker,
  onAddStroke,
  onAddSticker,
}: TraceOverlayProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<[number, number, number][] | null>(
    null,
  );
  const [rainbowIndex, setRainbowIndex] = useState<number>(0);

  const activeStrokeColor = rainbowMode
    ? RAINBOW_HUES[rainbowIndex % RAINBOW_HUES.length]!
    : color;

  const clientToSvgPoint = (
    event: PointerEvent<SVGSVGElement>,
  ): [number, number, number] | null => {
    const svg = svgRef.current;
    if (!svg) {
      return null;
    }
    const ctm = svg.getScreenCTM();
    if (!ctm) {
      return null;
    }
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return [local.x, local.y, event.pressure > 0 ? event.pressure : 0.5];
  };

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>): void => {
    if (!active) {
      return;
    }
    event.stopPropagation();

    if (toolMode === "sticker") {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const xPct = Math.max(4, Math.min(96, ((event.clientX - rect.left) / rect.width) * 100));
      const yPct = Math.max(4, Math.min(96, ((event.clientY - rect.top) / rect.height) * 100));
      onAddSticker({
        id: Date.now() + Math.random(),
        emoji: selectedSticker,
        xPct,
        yPct,
        rotation: Math.round((Math.random() - 0.5) * 28),
      });
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    const point = clientToSvgPoint(event);
    if (point) {
      setDraftPoints([point]);
    }
  };

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>): void => {
    if (!active || toolMode !== "brush" || !draftPoints) {
      return;
    }
    event.stopPropagation();
    const point = clientToSvgPoint(event);
    if (point) {
      setDraftPoints((prev) => (prev ? [...prev, point] : [point]));
    }
  };

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>): void => {
    if (!active || toolMode !== "brush" || !draftPoints) {
      return;
    }
    event.stopPropagation();
    if (draftPoints.length > 0) {
      onAddStroke({
        id: Date.now() + Math.random(),
        color: activeStrokeColor,
        size: brushSize,
        points: draftPoints,
      });
      if (rainbowMode) {
        setRainbowIndex((i) => (i + 1) % RAINBOW_HUES.length);
      }
    }
    setDraftPoints(null);
  };

  const renderStrokePath = (
    points: [number, number, number][],
    size: number,
  ): string => {
    const outline = getStroke(points, {
      size,
      thinning: 0.45,
      smoothing: 0.55,
      streamline: 0.5,
      simulatePressure: true,
    });
    return getSvgPathFromStroke(outline);
  };

  return (
    <>
      <svg
        ref={svgRef}
        className={`stage-trace-layer ${active ? "stage-trace-active" : ""} ${active && toolMode === "sticker" ? "cursor-stamp" : ""}`}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDraftPoints(null)}
      >
        {strokes.map((stroke) => (
          <path
            key={stroke.id}
            d={renderStrokePath(stroke.points, stroke.size)}
            fill={stroke.color}
            fillOpacity={0.82}
          />
        ))}
        {draftPoints ? (
          <path
            d={renderStrokePath(draftPoints, brushSize)}
            fill={activeStrokeColor}
            fillOpacity={0.86}
          />
        ) : null}
      </svg>

      {stickers.length > 0 ? (
        <div className="stage-sticker-layer" aria-hidden="true">
          {stickers.map((stamp) => (
            <span
              key={stamp.id}
              className="stamped-sticker"
              style={{
                left: `${stamp.xPct}%`,
                top: `${stamp.yPct}%`,
                transform: `translate(-50%, -50%) rotate(${stamp.rotation}deg)`,
              }}
            >
              {stamp.emoji}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
