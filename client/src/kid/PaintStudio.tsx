import DOMPurify from "dompurify";
import { getStroke } from "perfect-freehand";
import confetti from "canvas-confetti";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { sfx } from "./lib";
import "./paint.css";

const W = 1200;
const H = 800;

type Pt = [number, number, number];
type Stroke =
  | { kind: "pen"; color: string; size: number; rainbow: boolean; erase: boolean; points: Pt[] }
  | { kind: "stamp"; emoji: string; x: number; y: number; size: number };

const COLORS = ["#1d1d1d", "#ff3b5c", "#ff8a3d", "#ffd23f", "#3ce8b0", "#22b14c", "#4cc3ff", "#2a5bd7", "#9b6bff", "#ff5fa2", "#8b5a2b", "#ffffff"];
const SIZES = [8, 18, 36];
const STAMPS = ["⭐", "❤️", "🌈", "☁️", "🌞", "🌸", "🦋", "🚀", "🐱", "🌳"];

function pathFromStroke(pts: number[][]): Path2D {
  const p = new Path2D();
  if (!pts.length) return p;
  const first = pts[0] as number[];
  p.moveTo(first[0] ?? 0, first[1] ?? 0);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i] as number[];
    const b = (pts[i + 1] ?? pts[i]) as number[];
    p.quadraticCurveTo(a[0] ?? 0, a[1] ?? 0, ((a[0] ?? 0) + (b[0] ?? 0)) / 2, ((a[1] ?? 0) + (b[1] ?? 0)) / 2);
  }
  p.closePath();
  return p;
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke): void {
  if (s.kind === "stamp") {
    ctx.font = `${s.size}px "Apple Color Emoji","Segoe UI Emoji",sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(s.emoji, s.x, s.y);
    return;
  }
  const outline = getStroke(s.points, { size: s.size, thinning: 0.55, smoothing: 0.6, streamline: 0.45, simulatePressure: s.points.every((p) => p[2] === 0.5) });
  const path = pathFromStroke(outline);
  if (s.erase) {
    ctx.fillStyle = "#ffffff";
  } else if (s.rainbow) {
    const xs = s.points.map((p) => p[0]);
    const g = ctx.createLinearGradient(Math.min(...xs), 0, Math.max(...xs) + 1, 0);
    ["#ff3b5c", "#ff8a3d", "#ffd23f", "#3ce8b0", "#4cc3ff", "#9b6bff"].forEach((c, i) => g.addColorStop(i / 5, c));
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = s.color;
  }
  ctx.fill(path);
}

// ---------------------------------------------------------------------------
// Colours used in the F13 picture (no AI call: read straight from the SVG)
// ---------------------------------------------------------------------------
function toRgb(v: string): [number, number, number] | null {
  const c = v.trim().toLowerCase();
  let m = c.match(/^#([0-9a-f]{3})$/);
  if (m && m[1]) return [0, 1, 2].map((i) => parseInt((m as RegExpMatchArray)[1]![i]!.repeat(2), 16)) as [number, number, number];
  m = c.match(/^#([0-9a-f]{6})/);
  if (m && m[1]) return [0, 2, 4].map((i) => parseInt((m as RegExpMatchArray)[1]!.slice(i, i + 2), 16)) as [number, number, number];
  m = c.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}
const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;

export function extractPalette(svg: string, max = 8): string[] {
  const counts = new Map<string, { rgb: [number, number, number]; n: number }>();
  const re = /(?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const rgb = toRgb(m[1] ?? "");
    if (!rgb) continue;
    const key = hex(rgb);
    const e = counts.get(key);
    if (e) e.n += 1;
    else counts.set(key, { rgb, n: 1 });
  }
  const picks: { rgb: [number, number, number]; n: number }[] = [];
  for (const c of [...counts.values()].sort((a, b) => b.n - a.n)) {
    const [r, g, b] = c.rgb;
    const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (light > 0.93) continue; // paper white
    const near = picks.find((p) => Math.hypot(p.rgb[0] - r, p.rgb[1] - g, p.rgb[2] - b) < 42);
    if (near) near.n += c.n;
    else picks.push({ ...c });
  }
  return picks
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
    .map((p) => hex(p.rgb));
}

interface Props {
  coloringSvg?: string;
  coloringTitle?: string;
  onBringToLife: (jpegBase64: string, dataUrl: string) => void;
  onStroke?: () => void;
  onReward?: (why: string) => void;
}

export function PaintStudio({ coloringSvg, coloringTitle, onBringToLife, onStroke, onReward }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const currentRef = useRef<Stroke | null>(null);
  const [color, setColor] = useState(COLORS[1] as string);
  const [size, setSize] = useState(SIZES[1] as number);
  const [tool, setTool] = useState<"pen" | "rainbow" | "eraser" | "stamp">("pen");
  const [stamp, setStamp] = useState(STAMPS[0] as string);
  const [coloring, setColoring] = useState(Boolean(coloringSvg));
  const [count, setCount] = useState(0);
  const palette = useMemo(() => (coloringSvg ? extractPalette(coloringSvg) : []), [coloringSvg]);
  const [used, setUsed] = useState<Set<string>>(new Set());
  const rewarded = useRef(false);
  const [peekBig, setPeekBig] = useState(false);
  const [showPeek, setShowPeek] = useState(true);
  const peekSvg = useMemo(
    () => (coloringSvg ? DOMPurify.sanitize(coloringSvg, { USE_PROFILES: { svg: true, svgFilters: true } }) : ""),
    [coloringSvg],
  );

  const rebuildCache = useCallback(() => {
    const cache = cacheRef.current ?? document.createElement("canvas");
    cache.width = W;
    cache.height = H;
    cacheRef.current = cache;
    const ctx = cache.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    for (const s of strokesRef.current) drawStroke(ctx, s);
  }, []);

  const render = useCallback(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    if (!cacheRef.current) rebuildCache();
    if (cacheRef.current) ctx.drawImage(cacheRef.current, 0, 0);
    if (currentRef.current) drawStroke(ctx, currentRef.current);
  }, [rebuildCache]);

  useEffect(() => {
    rebuildCache();
    render();
  }, [rebuildCache, render]);

  const toCanvas = (e: RPE<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  const down = (e: RPE<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = toCanvas(e);
    if (tool === "stamp") {
      const st: Stroke = { kind: "stamp", emoji: stamp, x, y, size: size * 3 + 30 };
      strokesRef.current.push(st);
      const ctx = cacheRef.current?.getContext("2d");
      if (ctx) drawStroke(ctx, st);
      render();
      sfx("pop");
      setCount((c) => c + 1);
      onStroke?.();
      return;
    }
    currentRef.current = {
      kind: "pen",
      color,
      size: tool === "eraser" ? size * 1.6 : size,
      rainbow: tool === "rainbow",
      erase: tool === "eraser",
      points: [[x, y, e.pressure || 0.5]],
    };
    render();
  };

  const move = (e: RPE<HTMLCanvasElement>) => {
    const cur = currentRef.current;
    if (!cur || cur.kind !== "pen") return;
    const [x, y] = toCanvas(e);
    cur.points.push([x, y, e.pressure || 0.5]);
    render();
  };

  const up = () => {
    const cur = currentRef.current;
    if (!cur) return;
    currentRef.current = null;
    strokesRef.current.push(cur);
    const ctx = cacheRef.current?.getContext("2d");
    if (ctx) drawStroke(ctx, cur);
    render();
    setCount((c) => c + 1);
    onStroke?.();
    if (cur.kind === "pen" && !cur.erase && !cur.rainbow && palette.includes(cur.color) && !used.has(cur.color)) {
      const next = new Set(used);
      next.add(cur.color);
      setUsed(next);
      if (!rewarded.current && palette.length >= 3 && palette.every((c) => next.has(c))) {
        rewarded.current = true;
        sfx("fanfare");
        confetti({ particleCount: 140, spread: 100, origin: { y: 0.5 } });
        onReward?.("Colour copycat!");
      }
    }
  };

  const undo = () => {
    strokesRef.current.pop();
    rebuildCache();
    render();
    setCount((c) => Math.max(0, c - 1));
    sfx("tick");
  };

  const clear = () => {
    strokesRef.current = [];
    rebuildCache();
    render();
    setCount(0);
    sfx("whoosh");
  };

  /** Painting + (optional) F13 outline on top, as one picture. */
  const exportImage = async (): Promise<string> => {
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d");
    if (!ctx || !cacheRef.current) return "";
    ctx.drawImage(cacheRef.current, 0, 0);
    if (coloring && coloringSvg) {
      const clean = DOMPurify.sanitize(coloringSvg, { USE_PROFILES: { svg: true } }).replace(
        /<svg([^>]*)>/,
        '<svg$1><style>*{fill:none!important;stroke:#26203a!important;stroke-width:1.6px!important;vector-effect:non-scaling-stroke}text{display:none}</style>',
      );
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
      try {
        await img.decode();
        const scale = Math.min((W * 0.92) / img.width, (H * 0.92) / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.globalCompositeOperation = "multiply";
        ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
        ctx.globalCompositeOperation = "source-over";
      } catch {
        /* outline optional */
      }
    }
    return out.toDataURL("image/jpeg", 0.88);
  };

  const download = async () => {
    const url = await exportImage();
    const a = document.createElement("a");
    a.href = url;
    a.download = "my-curious-painting.jpg";
    a.click();
    sfx("ding");
  };

  const bringToLife = async () => {
    const url = await exportImage();
    if (url) onBringToLife(url.split(",")[1] ?? "", url);
  };

  const outline = coloringSvg && coloring ? DOMPurify.sanitize(coloringSvg, { USE_PROFILES: { svg: true } }) : "";

  return (
    <div className="paint">
      <div className="paint-head">
        <h2>🎨 Paint Studio</h2>
        <p>
          {coloring && coloringSvg
            ? `Colour in: ${coloringTitle ?? "your picture"}. The lines stay on top.`
            : "Draw anything you like. Then press ✨ Bring it to life and I will explore your drawing!"}
        </p>
      </div>

      <div className="paint-body">
        <div className="paint-tools glass">
          <div className="tool-row">
            {(
              [
                ["pen", "🖍️", "Crayon"],
                ["rainbow", "🌈", "Rainbow"],
                ["eraser", "🧽", "Eraser"],
                ["stamp", "⭐", "Stickers"],
              ] as const
            ).map(([id, e, name]) => (
              <button key={id} className={`tool ${tool === id ? "on" : ""}`} onClick={() => setTool(id)} title={name}>
                <span>{e}</span>
                <small>{name}</small>
              </button>
            ))}
          </div>

          {tool === "stamp" ? (
            <div className="stamps">
              {STAMPS.map((s) => (
                <button key={s} className={`stamp ${stamp === s ? "on" : ""}`} onClick={() => setStamp(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <>
            {palette.length ? (
              <div className="pic-palette">
                <span className="pal-title">Colours from the picture</span>
                <div className="pal-row">
                  {palette.map((c) => (
                    <button
                      key={c}
                      className={`swatch pal ${color === c && tool === "pen" ? "on" : ""} ${used.has(c) ? "used" : ""}`}
                      style={{ background: c }}
                      onClick={() => {
                        setColor(c);
                        setTool("pen");
                        sfx("tick");
                      }}
                      aria-label={`picture colour ${c}`}
                    >
                      {used.has(c) ? "✓" : ""}
                    </button>
                  ))}
                </div>
                <small className="pal-count">
                  {used.size}/{palette.length}
                </small>
              </div>
            ) : null}
            <div className="swatches">
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`swatch ${color === c && tool === "pen" ? "on" : ""}`}
                  style={{ background: c }}
                  onClick={() => {
                    setColor(c);
                    setTool("pen");
                  }}
                  aria-label={`colour ${c}`}
                />
              ))}
            </div>
            </>
          )}

          <div className="sizes">
            {SIZES.map((s) => (
              <button key={s} className={`size ${size === s ? "on" : ""}`} onClick={() => setSize(s)} aria-label={`size ${s}`}>
                <i style={{ width: s * 0.7 + 4, height: s * 0.7 + 4, background: tool === "pen" ? color : "#fff" }} />
              </button>
            ))}
          </div>

          <div className="tool-row">
            <button className="chip-btn" onClick={undo} disabled={!count}>
              ↩️ Undo
            </button>
            <button className="chip-btn" onClick={clear} disabled={!count}>
              🗑️ Clear
            </button>
          </div>
          {coloringSvg ? (
            <button className={`chip-btn ${coloring ? "on" : ""}`} onClick={() => setColoring((c) => !c)}>
              {coloring ? "📄 Hide the outline" : "📄 Colour in the picture"}
            </button>
          ) : null}
        </div>

        <div className="paint-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className={`paint-canvas tool-${tool}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          />
          {outline ? <div className="paint-outline" dangerouslySetInnerHTML={{ __html: outline }} /> : null}
          {peekSvg && showPeek ? (
            <div
              className={`peek ${peekBig ? "big" : ""}`}
              onPointerDown={() => setPeekBig(true)}
              onPointerUp={() => setPeekBig(false)}
              onPointerLeave={() => setPeekBig(false)}
              title="Hold to see the picture"
            >
              <span className="peek-tag">👀 Peek</span>
              <div className="peek-svg" dangerouslySetInnerHTML={{ __html: peekSvg }} />
            </div>
          ) : null}
          {peekSvg ? (
            <button className="peek-toggle" onClick={() => setShowPeek((v) => !v)} aria-label="Show or hide the original picture">
              {showPeek ? "🙈" : "👀"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="paint-actions">
        <button className="btn btn-blue" onClick={() => void download()} disabled={!count}>
          💾 Save my painting
        </button>
        <button className="btn btn-go" onClick={() => void bringToLife()} disabled={!count}>
          ✨ Bring it to life!
        </button>
      </div>
    </div>
  );
}
