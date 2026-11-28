import DOMPurify from "dompurify";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { MeasuredLabelBox } from "./RoughHighlightLayer";

export type XRayStyle = "off" | "flashlight" | "curtain" | "fade";

export interface XRayArtLayerProps {
  rawSvg: string;
  photoBase64: string | null;
  xrayStyle: XRayStyle;
  xrayFade: number; // 0 = photo, 1 = vector SVG
  curtainPct: number; // 0..100
  beamPos: { x: number; y: number }; // percentages 0..100
  beamRadiusPx: number;
  scannedLabelText?: string | null;
  onGeometryMeasured: (geometry: {
    viewBox: string;
    aspectRatio: number;
    boxes: MeasuredLabelBox[];
  }) => void;
}

function normalizeKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Layer 1 + Layer 2:
 * Renders the pixel-aligned F13 photo PNG (when present) and the IMMUTABLE
 * DOMPurify-sanitized F13 Espresso SVG without altering a single path, color,
 * or text attribute inside the SVG. Measures `<text>` bounding boxes strictly
 * read-only via getBBox() + getCTM() so sibling overlay layers align 1:1.
 */
export function XRayArtLayer({
  rawSvg,
  photoBase64,
  xrayStyle,
  xrayFade,
  curtainPct,
  beamPos,
  beamRadiusPx,
  scannedLabelText,
  onGeometryMeasured,
}: XRayArtLayerProps) {
  const svgHostRef = useRef<HTMLDivElement | null>(null);

  const sanitizedSvg = useMemo(() => {
    return DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject"],
      FORBID_ATTR: ["onload", "onerror", "onclick"],
    });
  }, [rawSvg]);

  useLayoutEffect(() => {
    const host = svgHostRef.current;
    if (!host) {
      return;
    }

    const svgEl = host.querySelector("svg");
    if (!svgEl) {
      return;
    }

    let viewBox = svgEl.getAttribute("viewBox")?.trim() ?? "";
    let vbW = 1024;
    let vbH = 1024;

    if (viewBox) {
      const nums = viewBox
        .split(/[\s,]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      if (nums.length === 4 && nums[2]! > 0 && nums[3]! > 0) {
        vbW = nums[2]!;
        vbH = nums[3]!;
      }
    } else {
      const wAttr = Number.parseFloat(svgEl.getAttribute("width") ?? "");
      const hAttr = Number.parseFloat(svgEl.getAttribute("height") ?? "");
      if (Number.isFinite(wAttr) && wAttr > 0 && Number.isFinite(hAttr) && hAttr > 0) {
        vbW = wAttr;
        vbH = hAttr;
      }
      viewBox = `0 0 ${vbW} ${vbH}`;
    }

    const svgCtm = svgEl.getCTM();
    const svgCtmInv = svgCtm ? svgCtm.inverse() : null;
    const textNodes = svgEl.querySelectorAll("text");
    const boxes: MeasuredLabelBox[] = [];
    const seen = new Set<string>();

    textNodes.forEach((node) => {
      const labelText = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!labelText) {
        return;
      }
      const key = normalizeKey(labelText);
      if (seen.has(key)) {
        return;
      }

      try {
        const bbox = node.getBBox();
        if (bbox.width <= 0 || bbox.height <= 0) {
          return;
        }

        let minX = bbox.x;
        let minY = bbox.y;
        let maxX = bbox.x + bbox.width;
        let maxY = bbox.y + bbox.height;

        const elCtm = node.getCTM();
        if (svgCtmInv && elCtm) {
          const relMatrix = svgCtmInv.multiply(elCtm);
          const corners = [
            new DOMPoint(bbox.x, bbox.y),
            new DOMPoint(bbox.x + bbox.width, bbox.y),
            new DOMPoint(bbox.x, bbox.y + bbox.height),
            new DOMPoint(bbox.x + bbox.width, bbox.y + bbox.height),
          ].map((pt) => pt.matrixTransform(relMatrix));

          minX = Math.min(...corners.map((c) => c.x));
          minY = Math.min(...corners.map((c) => c.y));
          maxX = Math.max(...corners.map((c) => c.x));
          maxY = Math.max(...corners.map((c) => c.y));
        }

        seen.add(key);
        boxes.push({
          key,
          labelText,
          x: minX,
          y: minY,
          width: Math.max(16, maxX - minX),
          height: Math.max(14, maxY - minY),
        });
      } catch {
        // Ignore non-rendered SVG text nodes safely
      }
    });

    onGeometryMeasured({
      viewBox,
      aspectRatio: vbW / vbH,
      boxes,
    });
  }, [sanitizedSvg, onGeometryMeasured]);

  const showPhoto = Boolean(photoBase64) && xrayStyle !== "off";
  const photoDataUri = photoBase64
    ? `data:image/png;base64,${photoBase64}`
    : null;

  const photoMaskStyle =
    xrayStyle === "flashlight"
      ? {
          WebkitMaskImage: `radial-gradient(circle ${beamRadiusPx}px at ${beamPos.x}% ${beamPos.y}%, transparent 0%, transparent 74%, rgba(0,0,0,0.45) 88%, black 100%)`,
          maskImage: `radial-gradient(circle ${beamRadiusPx}px at ${beamPos.x}% ${beamPos.y}%, transparent 0%, transparent 74%, rgba(0,0,0,0.45) 88%, black 100%)`,
        }
      : xrayStyle === "curtain"
        ? {
            clipPath: `inset(0 ${Math.max(0, Math.min(100, 100 - curtainPct))}% 0 0)`,
          }
        : xrayStyle === "fade"
          ? {
              opacity: Math.max(0, Math.min(1, 1 - xrayFade)),
            }
          : undefined;

  const svgOpacity =
    showPhoto && xrayStyle === "fade"
      ? Math.max(0.15, Math.min(1, xrayFade))
      : 1;

  return (
    <>
      {/* Layer 2: Immutable F13 Espresso SVG (never mutated!) */}
      <div
        ref={svgHostRef}
        className="stage-immutable-svg"
        style={{ opacity: svgOpacity }}
        dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
      />

      {/* Layer 1/X-Ray Overlay: Solid white backing + pixel-aligned F13 PNG so transparent PNGs cleanly mask SVG labels */}
      {showPhoto && photoDataUri ? (
        <div className="stage-photo-mask-wrap" style={photoMaskStyle}>
          <img
            className="stage-aligned-photo"
            src={photoDataUri}
            alt="Pixel-aligned F13 photorealistic X-Ray layer"
            draggable={false}
          />
        </div>
      ) : null}

      {/* Sci-Fi Spy X-Ray Radar Ring */}
      {showPhoto && xrayStyle === "flashlight" ? (
        <div
          className={`xray-flashlight-ring ${scannedLabelText ? "locked" : ""}`}
          style={{
            left: `${beamPos.x}%`,
            top: `${beamPos.y}%`,
            width: `${beamRadiusPx * 2}px`,
            height: `${beamRadiusPx * 2}px`,
          }}
          aria-hidden="true"
        >
          <span className="xray-radar-spin" />
          <span className="xray-hud-tag">
            {scannedLabelText ? `🎯 LOCKED: ${scannedLabelText}` : "📡 SCANNING..."}
          </span>
        </div>
      ) : null}

      {/* Tactile Curtain Wipe Beam */}
      {showPhoto && xrayStyle === "curtain" ? (
        <div
          className="xray-curtain-beam"
          style={{ left: `${curtainPct}%` }}
          aria-hidden="true"
        >
          <span className="xray-curtain-knob">⇄</span>
        </div>
      ) : null}
    </>
  );
}
