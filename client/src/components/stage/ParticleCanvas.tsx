import type { StageParticlePreset } from "@curious-minds/shared";
import { useEffect, useRef } from "react";

export interface ParticleBurst {
  id: number;
  preset: StageParticlePreset;
}

export interface ParticleCanvasProps {
  ambientPreset: StageParticlePreset;
  burst: ParticleBurst | null;
  accentColor: string;
  secondaryColor: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  color: string;
  rotation: number;
  vRot: number;
  kind: StageParticlePreset;
}

function createParticle(
  width: number,
  height: number,
  kind: StageParticlePreset,
  isBurst: boolean,
  accentColor: string,
  secondaryColor: string,
): Particle {
  const palette: Record<StageParticlePreset, string[]> = {
    sparkles: [accentColor, secondaryColor, "#fbbf24", "#38bdf8", "#a855f7"],
    flames: ["#ef4444", "#f97316", "#facc15", "#fef08a"],
    bubbles: ["#38bdf8", "#7dd3fc", "#a5f3fc", "#c4b5fd"],
    rain: ["#38bdf8", "#60a5fa", "#93c5fd"],
    snow: ["#ffffff", "#e0f2fe", "#dbeafe"],
    stars: ["#fbbf24", "#fde047", "#a78bfa", "#38bdf8"],
    confetti: ["#ef4444", "#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6"],
  };

  const colors = palette[kind];
  const color = colors[Math.floor(Math.random() * colors.length)]!;

  if (isBurst) {
    const cx = width * (0.3 + Math.random() * 0.4);
    const cy = kind === "flames" ? height * 0.85 : height * (0.3 + Math.random() * 0.35);
    const angle =
      kind === "flames"
        ? -Math.PI / 2 + (Math.random() - 0.5) * 0.9
        : Math.random() * Math.PI * 2;
    const speed =
      kind === "flames"
        ? 2.8 + Math.random() * 4.5
        : 2 + Math.random() * 5.2;

    return {
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (kind === "bubbles" ? 1.8 : 0),
      size: kind === "bubbles" ? 6 + Math.random() * 14 : 4 + Math.random() * 8,
      alpha: 0.95,
      life: 0,
      maxLife: 55 + Math.random() * 55,
      color,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.18,
      kind,
    };
  }

  // Gentle ambient particle
  if (kind === "rain") {
    return {
      x: Math.random() * width,
      y: -15,
      vx: -0.9,
      vy: 6.5 + Math.random() * 3.5,
      size: 10 + Math.random() * 8,
      alpha: 0.45,
      life: 0,
      maxLife: 90,
      color,
      rotation: 0,
      vRot: 0,
      kind,
    };
  }

  if (kind === "bubbles") {
    return {
      x: Math.random() * width,
      y: height + 10,
      vx: (Math.random() - 0.5) * 0.5,
      vy: -(0.6 + Math.random() * 1.1),
      size: 5 + Math.random() * 10,
      alpha: 0.35,
      life: 0,
      maxLife: 190,
      color,
      rotation: 0,
      vRot: 0,
      kind,
    };
  }

  if (kind === "snow") {
    return {
      x: Math.random() * width,
      y: -10,
      vx: (Math.random() - 0.5) * 0.8,
      vy: 0.7 + Math.random() * 1.1,
      size: 3 + Math.random() * 4.5,
      alpha: 0.65,
      life: 0,
      maxLife: 220,
      color,
      rotation: 0,
      vRot: 0.02,
      kind,
    };
  }

  return {
    x: Math.random() * width,
    y: Math.random() * height,
    vx: (Math.random() - 0.5) * 0.45,
    vy: -(0.2 + Math.random() * 0.45),
    size: 2.5 + Math.random() * 4,
    alpha: 0.45,
    life: 0,
    maxLife: 130 + Math.random() * 90,
    color,
    rotation: Math.random() * Math.PI,
    vRot: (Math.random() - 0.5) * 0.04,
    kind,
  };
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  size: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const mid = angle + Math.PI / 4;
    const ox = Math.cos(angle) * size;
    const oy = Math.sin(angle) * size;
    const ix = Math.cos(mid) * (size * 0.32);
    const iy = Math.sin(mid) * (size * 0.32);
    if (i === 0) {
      ctx.moveTo(ox, oy);
    } else {
      ctx.lineTo(ox, oy);
    }
    ctx.lineTo(ix, iy);
  }
  ctx.closePath();
  ctx.fill();
}

export function ParticleCanvas({
  ambientPreset,
  burst,
  accentColor,
  secondaryColor,
}: ParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 640, height: 520 });

  useEffect(() => {
    if (!burst) {
      return;
    }
    const { width, height } = sizeRef.current;
    const count = burst.preset === "flames" ? 65 : 52;
    for (let i = 0; i < count; i++) {
      particlesRef.current.push(
        createParticle(width, height, burst.preset, true, accentColor, secondaryColor),
      );
    }
  }, [burst, accentColor, secondaryColor]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const updateCanvasSize = (): void => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      sizeRef.current = { width, height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    updateCanvasSize();
    const observer = new ResizeObserver(updateCanvasSize);
    observer.observe(canvas);

    let animId = 0;
    let frameCount = 0;

    const tick = (): void => {
      frameCount += 1;
      const { width, height } = sizeRef.current;
      ctx.clearRect(0, 0, width, height);

      // Spawn light ambient particles
      const spawnInterval = ambientPreset === "rain" ? 4 : 16;
      if (frameCount % spawnInterval === 0 && particlesRef.current.length < 180) {
        particlesRef.current.push(
          createParticle(width, height, ambientPreset, false, accentColor, secondaryColor),
        );
      }

      const next: Particle[] = [];
      for (const p of particlesRef.current) {
        p.life += 1;
        if (p.life >= p.maxLife) {
          continue;
        }
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vRot;

        if (p.kind === "confetti") {
          p.vy += 0.08;
          p.vx *= 0.99;
        } else if (p.kind === "flames") {
          p.vy -= 0.04;
          p.vx *= 0.98;
        } else if (p.kind === "bubbles") {
          p.x += Math.sin(p.life * 0.08) * 0.35;
        }

        const progress = p.life / p.maxLife;
        const fade = progress < 0.15 ? progress / 0.15 : 1 - (progress - 0.15) / 0.85;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha * fade));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);

        if (p.kind === "bubbles") {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = "rgba(255,255,255,0.45)";
          ctx.beginPath();
          ctx.arc(-p.size * 0.3, -p.size * 0.3, p.size * 0.25, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === "rain") {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(-2, p.size);
          ctx.stroke();
        } else if (p.kind === "confetti") {
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
        } else if (p.kind === "sparkles" || p.kind === "stars") {
          ctx.fillStyle = p.color;
          drawFourPointStar(ctx, p.size * 1.35);
        } else {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
        next.push(p);
      }

      particlesRef.current = next;
      animId = window.requestAnimationFrame(tick);
    };

    animId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(animId);
      observer.disconnect();
    };
  }, [ambientPreset, accentColor, secondaryColor]);

  return (
    <canvas
      ref={canvasRef}
      className="stage-particle-canvas"
      aria-hidden="true"
    />
  );
}
