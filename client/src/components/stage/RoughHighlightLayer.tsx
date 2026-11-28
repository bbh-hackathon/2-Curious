import { useEffect, useRef } from "react";
import rough from "roughjs";

export interface MeasuredLabelBox {
  key: string;
  labelText: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoughHighlightLayerProps {
  viewBox: string;
  boxes: MeasuredLabelBox[];
  discoveredKeys: ReadonlySet<string>;
  activeKey: string | null;
  spotlightActive: boolean;
  accentColor: string;
  secondaryColor: string;
}

/**
 * Non-destructive sibling SVG overlay powered by RoughJS.
 * Draws playful hand-sketched highlight circles and spotlight masks
 * aligned 1:1 with the untouched F13 SVG viewBox.
 */
export function RoughHighlightLayer({
  viewBox,
  boxes,
  discoveredKeys,
  activeKey,
  spotlightActive,
  accentColor,
  secondaryColor,
}: RoughHighlightLayerProps) {
  const sketchGroupRef = useRef<SVGGElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeBox = activeKey
    ? boxes.find((box) => box.key === activeKey) ?? null
    : null;

  useEffect(() => {
    const svg = svgRef.current;
    const group = sketchGroupRef.current;
    if (!svg || !group) {
      return;
    }

    while (group.firstChild) {
      group.removeChild(group.firstChild);
    }

    const rc = rough.svg(svg);

    for (const box of boxes) {
      const isFocused = box.key === activeKey;
      const isDiscovered = discoveredKeys.has(box.key);

      if (!isFocused && !isDiscovered) {
        continue;
      }

      const padX = isFocused ? 18 : 10;
      const padY = isFocused ? 12 : 7;

      if (isFocused) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        const ellipse = rc.ellipse(
          cx,
          cy,
          box.width + padX * 2.3,
          box.height + padY * 2.5,
          {
            stroke: secondaryColor,
            strokeWidth: 4.5,
            roughness: 1.8,
            bowing: 1.6,
            fill: `${secondaryColor}22`,
            fillStyle: "hachure",
            hachureGap: 10,
          },
        );
        group.appendChild(ellipse);
      } else if (isDiscovered) {
        const underline = rc.line(
          box.x - 4,
          box.y + box.height + 5,
          box.x + box.width + 4,
          box.y + box.height + 5,
          {
            stroke: accentColor,
            strokeWidth: 3.5,
            roughness: 1.4,
          },
        );
        group.appendChild(underline);
      }
    }
  }, [boxes, discoveredKeys, activeKey, accentColor, secondaryColor]);

  const vbNums = viewBox
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  const [vbX, vbY, vbW, vbH] =
    vbNums.length === 4 ? vbNums : [0, 0, 1024, 1024];

  return (
    <svg
      ref={svgRef}
      className="stage-rough-layer"
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {spotlightActive && activeBox ? (
        <defs>
          <mask id="cm-tour-spotlight-mask">
            <rect x={vbX} y={vbY} width={vbW} height={vbH} fill="white" />
            <ellipse
              cx={activeBox.x + activeBox.width / 2}
              cy={activeBox.y + activeBox.height / 2}
              rx={Math.max(activeBox.width * 0.9, 105)}
              ry={Math.max(activeBox.height * 1.9, 68)}
              fill="black"
            />
          </mask>
        </defs>
      ) : null}

      {spotlightActive && activeBox ? (
        <rect
          x={vbX}
          y={vbY}
          width={vbW}
          height={vbH}
          fill="rgba(15, 23, 42, 0.44)"
          mask="url(#cm-tour-spotlight-mask)"
        />
      ) : null}

      <g ref={sketchGroupRef} />
    </svg>
  );
}
