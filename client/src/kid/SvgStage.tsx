import DOMPurify from "dompurify";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export interface StagePart {
  label: string;
  key: string;
  anchor: { x: number; y: number };
  box: { x: number; y: number; w: number; h: number };
}

interface Props {
  svg: string;
  photoBase64?: string;
  labels: string[];
  selected: string | null;
  discovered: Set<string>;
  quizTarget?: string | null;
  hideLabels?: boolean;
  xray: number; // 0 = drawing, 1 = photo
  exploded: boolean;
  onSelect?: (label: string) => void;
  onParts?: (parts: StagePart[]) => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

type Pt = { x: number; y: number };

function toRoot(el: Element, root: SVGSVGElement, p: Pt): Pt {
  let point = new DOMPoint(p.x, p.y);
  let node: Element | null = el;
  while (node && node !== root) {
    const g = node as SVGGraphicsElement;
    const t = g.transform?.baseVal?.consolidate?.();
    if (t) point = point.matrixTransform(t.matrix);
    node = node.parentElement;
  }
  return { x: point.x, y: point.y };
}

function rootBox(el: SVGGraphicsElement, root: SVGSVGElement) {
  const b = el.getBBox();
  const corners = [
    toRoot(el, root, { x: b.x, y: b.y }),
    toRoot(el, root, { x: b.x + b.width, y: b.y }),
    toRoot(el, root, { x: b.x, y: b.y + b.height }),
    toRoot(el, root, { x: b.x + b.width, y: b.y + b.height }),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function distToBox(p: Pt, b: StagePart["box"]): number {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.w));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.h));
  return Math.hypot(dx, dy);
}

/** Endpoints of straight leader lines (line, polyline, simple paths). */
function leaderSegments(root: SVGSVGElement): [Pt, Pt][] {
  const segs: [Pt, Pt][] = [];
  root.querySelectorAll("line").forEach((l) => {
    const a = { x: l.x1.baseVal.value, y: l.y1.baseVal.value };
    const b = { x: l.x2.baseVal.value, y: l.y2.baseVal.value };
    segs.push([toRoot(l, root, a), toRoot(l, root, b)]);
  });
  root.querySelectorAll("polyline").forEach((pl) => {
    const pts = Array.from(pl.points);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first && last && pts.length <= 4) {
      segs.push([toRoot(pl, root, first), toRoot(pl, root, last)]);
    }
  });
  root.querySelectorAll("path").forEach((p) => {
    const d = p.getAttribute("d") ?? "";
    if (d.length > 120 || /[a-zA-KN-Z]/.test(d.replace(/[eE][-+]?\d/g, ""))) return; // only M/L
    const nums = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (nums.length < 4 || nums.length > 8) return;
    const a = { x: nums[0] ?? 0, y: nums[1] ?? 0 };
    const b = { x: nums[nums.length - 2] ?? 0, y: nums[nums.length - 1] ?? 0 };
    segs.push([toRoot(p, root, a), toRoot(p, root, b)]);
  });
  return segs;
}

/** DOMPurify drops comments, so copy F13's `<!--part name-->` into data-part first. */
function tagComponents(raw: string): string {
  try {
    const doc = new DOMParser().parseFromString(raw, "image/svg+xml");
    if (doc.querySelector("parsererror")) return raw;
    doc.querySelectorAll("g[data-component-id]").forEach((g) => {
      const walker = doc.createTreeWalker(g, NodeFilter.SHOW_COMMENT);
      const c = walker.nextNode();
      const name = (c?.textContent ?? "").trim();
      if (name) g.setAttribute("data-part", name);
    });
    return new XMLSerializer().serializeToString(doc);
  } catch {
    return raw;
  }
}

export function SvgStage(props: Props) {
  const { svg, photoBase64, labels, selected, discovered, quizTarget, hideLabels, xray, exploded, onSelect, onParts } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const partsRef = useRef<StagePart[]>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const [aspect, setAspect] = useState(1);
  const [zoom, setZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => setZoom(1), [svg]);

  // Mount the untouched F13 SVG and build the interactive overlay.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = DOMPurify.sanitize(tagComponents(svg), { USE_PROFILES: { svg: true, svgFilters: true } });
    const root = host.querySelector("svg");
    if (!root) return;
    root.setAttribute("width", "100%");
    root.setAttribute("height", "100%");
    root.setAttribute("preserveAspectRatio", "xMidYMid meet");
    if (!root.getAttribute("viewBox")) {
      const w = parseFloat(root.getAttribute("width") || "1024") || 1024;
      const h = parseFloat(root.getAttribute("height") || "1024") || 1024;
      root.setAttribute("viewBox", `0 0 ${w} ${h}`);
    }
    const vb = root.viewBox.baseVal;
    const vbW = vb && vb.width ? vb.width : 1024;

    const wanted = new Map(labels.map((l) => [norm(l), l]));
    const texts = Array.from(root.querySelectorAll("text"));
    const byKey = new Map<string, { label: string; els: SVGTextElement[] }>();
    for (const t of texts) {
      const content = (t.textContent ?? "").replace(/\s+/g, " ").trim();
      if (content.length < 2 || content.length > 40) continue;
      const key = norm(content);
      if (wanted.size > 0 && !wanted.has(key)) continue;
      const entry = byKey.get(key) ?? { label: wanted.get(key) ?? content, els: [] };
      entry.els.push(t);
      byKey.set(key, entry);
    }

    const segs = leaderSegments(root);
    const near = Math.max(14, vbW * 0.03);
    const parts: StagePart[] = [];
    for (const [key, { label, els }] of byKey) {
      const first = els[0];
      if (!first) continue;
      let box: StagePart["box"];
      try {
        box = rootBox(first, root);
      } catch {
        continue;
      }
      let anchor: Pt = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      let best = Infinity;
      for (const [a, b] of segs) {
        const da = distToBox(a, box);
        const db = distToBox(b, box);
        const [d, other] = da < db ? [da, b] : [db, a];
        const len = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < near && d < best && len > near * 0.8) {
          best = d;
          anchor = other;
        }
      }
      for (const el of els) {
        el.setAttribute("data-label", label);
        el.classList.add("kid-label");
      }
      parts.push({ label, key, anchor, box });
    }
    // F13 groups every shape as <g data-component-id> with its part name in a comment.
    const compsByKey = new Map<string, SVGGElement[]>();
    root.querySelectorAll<SVGGElement>("g[data-component-id]").forEach((g) => {
      const name = norm(g.getAttribute("data-part") ?? "");
      if (!name) return;
      const list = compsByKey.get(name) ?? [];
      list.push(g);
      compsByKey.set(name, list);
    });
    const dots = Array.from(root.querySelectorAll("circle"))
      .filter((c) => c.r.baseVal.value < vbW * 0.004)
      .map((c) => toRoot(c, root, { x: c.cx.baseVal.value, y: c.cy.baseVal.value }));
    for (const p of parts) {
      const comps = compsByKey.get(p.key);
      if (!comps?.length) continue;
      const boxes = comps.map((g) => {
        try {
          return rootBox(g, root);
        } catch {
          return null;
        }
      }).filter((b): b is StagePart["box"] => b !== null);
      for (const g of comps) {
        g.classList.add("kid-comp");
        g.setAttribute("data-label", p.label);
      }
      // Leader dot that lies on this part, nearest to its label.
      const textC = { x: p.box.x + p.box.w / 2, y: p.box.y + p.box.h / 2 };
      let bestDot: Pt | null = null;
      let bestD = Infinity;
      for (const d of dots) {
        if (!boxes.some((b) => distToBox(d, b) <= vbW * 0.004)) continue;
        const dd = Math.hypot(d.x - textC.x, d.y - textC.y);
        if (dd < bestD) {
          bestD = dd;
          bestDot = d;
        }
      }
      if (bestDot) {
        p.anchor = bestDot;
      } else if (boxes.length && !segs.length) {
        const big = boxes.reduce((a, b) => (a.w * a.h > b.w * b.h ? a : b));
        p.anchor = { x: big.x + big.w / 2, y: big.y + big.h / 2 };
      }
    }
    partsRef.current = parts;
    setAspect(vb && vb.width && vb.height ? Math.min(2.4, Math.max(0.7, vb.width / vb.height)) : 1);

    // Overlay: highlight pill behind label + pulsing hotspot at the part.
    const overlay = document.createElementNS(SVG_NS, "g");
    overlay.setAttribute("class", "kid-overlay");
    const r = vbW * 0.016;
    for (const p of parts) {
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "kid-part");
      g.setAttribute("data-label", p.label);
      g.setAttribute("data-key", p.key);

      const pill = document.createElementNS(SVG_NS, "rect");
      const pad = r * 0.6;
      pill.setAttribute("x", String(p.box.x - pad));
      pill.setAttribute("y", String(p.box.y - pad));
      pill.setAttribute("width", String(p.box.w + pad * 2));
      pill.setAttribute("height", String(p.box.h + pad * 2));
      pill.setAttribute("rx", String(r));
      pill.setAttribute("class", "kid-pill");
      g.appendChild(pill);

      const halo = document.createElementNS(SVG_NS, "circle");
      halo.setAttribute("cx", String(p.anchor.x));
      halo.setAttribute("cy", String(p.anchor.y));
      halo.setAttribute("r", String(r * 1.5));
      halo.setAttribute("class", "kid-halo");
      g.appendChild(halo);

      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", String(p.anchor.x));
      dot.setAttribute("cy", String(p.anchor.y));
      dot.setAttribute("r", String(r * 0.55));
      dot.setAttribute("class", "kid-dot");
      g.appendChild(dot);

      const q = document.createElementNS(SVG_NS, "g");
      q.setAttribute("class", "kid-q");
      const qc = document.createElementNS(SVG_NS, "rect");
      qc.setAttribute("x", String(p.box.x - pad));
      qc.setAttribute("y", String(p.box.y - pad));
      qc.setAttribute("width", String(p.box.w + pad * 2));
      qc.setAttribute("height", String(p.box.h + pad * 2));
      qc.setAttribute("rx", String(r));
      q.appendChild(qc);
      const qt = document.createElementNS(SVG_NS, "text");
      qt.setAttribute("x", String(p.box.x + p.box.w / 2));
      qt.setAttribute("y", String(p.box.y + p.box.h / 2));
      qt.setAttribute("text-anchor", "middle");
      qt.setAttribute("dominant-baseline", "central");
      qt.setAttribute("font-size", String(Math.max(p.box.h, r * 1.6)));
      qt.setAttribute("class", "kid-q-text");
      qt.textContent = "?";
      q.appendChild(qt);
      g.appendChild(q);

      overlay.appendChild(g);
    }
    root.appendChild(overlay);

    const handleClick = (ev: PointerEvent) => {
      const target = ev.target as Element | null;
      const tagged = target?.closest("[data-label]");
      const direct = tagged?.getAttribute("data-label");
      if (direct) {
        onSelectRef.current?.(direct);
        return;
      }
      // Clicked on a shape: pick the part whose hotspot lies inside it.
      if (target && target instanceof SVGGraphicsElement && target !== root) {
        try {
          const b = rootBox(target, root);
          const area = b.w * b.h;
          const vbArea = (vb?.width || 1024) * (vb?.height || 1024);
          if (area > vbArea * 0.6) return; // background
          let bestPart: StagePart | null = null;
          let bestD = Infinity;
          const cx = b.x + b.w / 2;
          const cy = b.y + b.h / 2;
          for (const p of partsRef.current) {
            const inside = distToBox(p.anchor, b) <= r;
            if (!inside) continue;
            const d = Math.hypot(p.anchor.x - cx, p.anchor.y - cy);
            if (d < bestD) {
              bestD = d;
              bestPart = p;
            }
          }
          if (bestPart) onSelectRef.current?.(bestPart.label);
        } catch {
          /* ignore */
        }
      }
    };
    let downAt: { x: number; y: number; ev: PointerEvent } | null = null;
    const onDown = (ev: PointerEvent) => {
      downAt = { x: ev.clientX, y: ev.clientY, ev };
      // Mouse: select at once (the 3D tilt can move the card before mouseup).
      if (ev.pointerType === "mouse") {
        handleClick(ev);
        downAt = null;
      }
    };
    const onUp = (ev: PointerEvent) => {
      if (!downAt) return;
      const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
      if (moved < 10) handleClick(downAt.ev);
      downAt = null;
    };
    const onCancel = () => {
      downAt = null;
    };
    root.addEventListener("pointerdown", onDown);
    root.addEventListener("pointerup", onUp);
    root.addEventListener("pointercancel", onCancel);
    onParts?.(parts);
    return () => {
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("pointerup", onUp);
      root.removeEventListener("pointercancel", onCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg, labels]);

  // Reflect selection / discovery / quiz state as classes.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.querySelectorAll<SVGGElement>(".kid-part").forEach((g) => {
      const label = g.getAttribute("data-label") ?? "";
      g.classList.toggle("is-selected", label === selected);
      g.classList.toggle("is-found", discovered.has(label));
      g.classList.toggle("is-target", label === quizTarget);
    });
    host.querySelectorAll<SVGGElement>("g.kid-comp").forEach((g) => {
      const label = g.getAttribute("data-label") ?? "";
      g.classList.toggle("is-selected", label === selected);
      g.classList.toggle("is-target", label === quizTarget);
    });
    host.querySelectorAll<SVGTextElement>("text.kid-label").forEach((t) => {
      t.classList.toggle("is-selected", t.getAttribute("data-label") === selected);
    });
  }, [selected, discovered, quizTarget, svg]);

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || zoom > 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    setTilt({ x: py * -5, y: px * 6 });
  };

  const baseRot = exploded ? "translateX(10%) scale(0.58) rotateY(-24deg) rotateX(6deg)" : "";
  // When zoomed in, keep the selected part or quiz target in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || zoom <= 1) return;
    const dot = el.querySelector(".kid-part.is-target .kid-dot, .kid-part.is-selected .kid-dot");
    if (!dot) return;
    const c = el.getBoundingClientRect();
    const d = dot.getBoundingClientRect();
    el.scrollTo({
      left: el.scrollLeft + (d.left + d.width / 2) - (c.left + c.width / 2),
      top: el.scrollTop + (d.top + d.height / 2) - (c.top + c.height / 2),
      behavior: "smooth",
    });
  }, [quizTarget, selected, zoom]);

  const zoomTo = (z: number) => {
    const el = scrollRef.current;
    const next = Math.max(1, Math.min(3, Math.round(z * 10) / 10));
    // keep the centre of the view in place
    const cx = el ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5;
    const cy = el ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : 0.5;
    setZoom(next);
    setTilt({ x: 0, y: 0 });
    requestAnimationFrame(() => {
      if (!el) return;
      el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
    });
  };
  const zoomed = zoom > 1;

  return (
    <div className={`stage-wrap ${zoomed ? "is-zoomed" : ""} ${exploded ? "is-exploded" : ""}`}>
      <div className="zoom-ctl" role="group" aria-label="Zoom the picture">
        <button onClick={() => zoomTo(zoom - 0.5)} disabled={!zoomed} aria-label="Zoom out">−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button onClick={() => zoomTo(zoom + 0.5)} disabled={zoom >= 3} aria-label="Zoom in">+</button>
      </div>
    <div className="stage3d" ref={scrollRef} onPointerMove={onMove} onPointerLeave={() => setTilt({ x: 0, y: 0 })}>
      <div className="stage-floor" />
      <div
        className={`card3d ${exploded ? "is-exploded" : ""} ${hideLabels ? "hide-labels" : ""} ${quizTarget ? "has-target" : ""}`}
        style={{
          transform: zoomed ? "none" : exploded ? baseRot : `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`,
          aspectRatio: String(aspect),
          ...(zoomed ? { width: `${zoom * 100}%`, maxWidth: "none", maxHeight: "none" } : {}),
        }}
      >
        <div className="layer layer-paper" />
        {photoBase64 ? (
          <div className="layer layer-photo" style={{ opacity: exploded ? 1 : xray }}>
            <img alt="Photo view" src={`data:image/png;base64,${photoBase64}`} />
            {exploded ? <span className="layer-tag">📷 Real</span> : null}
          </div>
        ) : null}
        <div
          className="layer layer-svg kid-svg"
          ref={hostRef}
          style={{ opacity: exploded ? 1 : 1 - xray * 0.92 }}
        />
        {exploded ? (
          <div className="layer layer-top-tag" aria-hidden="true">
            <span className="layer-tag">✏️ Drawing</span>
          </div>
        ) : null}
        <div className="layer layer-shine" />
      </div>
    </div>
    </div>
  );
}
