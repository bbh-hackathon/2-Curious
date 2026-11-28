import { deflateSync } from "node:zlib";
import type { ExperienceMode, StageSampleMeta } from "@curious-minds/shared";

export interface DevStageSample {
  meta: StageSampleMeta;
  subject: string;
  svg: string;
  photoBase64?: string;
}

// Minimal pure-Node PNG encoder for pixel-aligned X-Ray sample photos (zero extra deps)
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

type Rgba = [number, number, number, number];

function renderProceduralPng(
  size: number,
  pixelAt: (x: number, y: number, size: number) => Rgba,
): string {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelAt(x, y, size);
      const px = rowOffset + 1 + x * 4;
      raw[px] = Math.max(0, Math.min(255, Math.round(r)));
      raw[px + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[px + 2] = Math.max(0, Math.min(255, Math.round(b)));
      raw[px + 3] = Math.max(0, Math.min(255, Math.round(a)));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function mixColor(base: Rgba, overlay: Rgba, alpha: number): Rgba {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    base[0] * (1 - a) + overlay[0] * a,
    base[1] * (1 - a) + overlay[1] * a,
    base[2] * (1 - a) + overlay[2] * a,
    255,
  ];
}

// Sample 1: Pixel-aligned shaded photo for the Red Bicycle (1024x1024 coordinate space)
function createBicyclePhotoBase64(): string {
  return renderProceduralPng(256, (px, py, size) => {
    const x = (px / size) * 1024;
    const y = (py / size) * 1024;

    // Warm sunlit park studio gradient background (photorealistic feel vs crisp white SVG)
    const skyRatio = Math.min(1, y / 760);
    let col: Rgba = [
      230 + (248 - 230) * skyRatio,
      238 + (241 - 238) * skyRatio,
      250 + (226 - 250) * skyRatio,
      255,
    ];

    // Ground cobblestone warm strip below wheels
    if (y > 745) {
      const gFade = Math.min(1, (y - 745) / 140);
      const texture = Math.sin(x * 0.08) * Math.cos(y * 0.14) * 5;
      col = mixColor(col, [188 + texture, 179 + texture, 166 + texture, 255], 0.55 + 0.3 * gFade);
    }

    // Soft ground shadow under bicycle
    const shadowDist = Math.hypot((x - 515) / 290, (y - 758) / 24);
    if (shadowDist < 1) {
      col = mixColor(col, [70, 66, 62, 255], (1 - shadowDist) * 0.35);
    }

    // Front & rear rubber tires + metallic rims (exact SVG wheel centers: (300, 620) & (724, 620), r=125)
    for (const cx of [300, 724]) {
      const d = Math.hypot(x - cx, y - 620);
      if (Math.abs(d - 125) < 16) {
        const shade = 40 + ((y - 495) / 250) * 28;
        col = [shade, shade + 2, shade + 6, 255];
      } else if (Math.abs(d - 108) < 5) {
        col = [205, 212, 220, 255];
      } else if (d < 20) {
        col = [155, 162, 172, 255];
      }
    }

    // Wicker basket at front (x: 705..815, y: 315..410)
    if (x >= 705 && x <= 815 && y >= 315 && y <= 410) {
      const weave = ((Math.floor(x / 12) + Math.floor(y / 12)) % 2) * 18;
      col = [182 + weave, 128 + weave, 68 + weave * 0.5, 255];
    }

    // Glossy metallic crimson frame tubes matching exact SVG geometry
    const tubes: [number, number, number, number, number][] = [
      [300, 620, 488, 620, 11], // chainstay
      [300, 620, 412, 420, 11], // seatstay
      [488, 620, 412, 420, 13], // seat tube
      [412, 420, 668, 405, 13], // top tube
      [488, 620, 668, 405, 14], // down tube
      [668, 405, 724, 620, 12], // fork
      [668, 405, 650, 322, 11], // stem
    ];
    for (const [x1, y1, x2, y2, r] of tubes) {
      const d = distToSegment(x, y, x1, y1, x2, y2);
      if (d < r) {
        const spec = Math.max(0, 1 - d / r);
        col = [
          185 + spec * 68,
          24 + spec * 45,
          28 + spec * 35,
          255,
        ];
      }
    }

    // Handlebar chrome curve
    if (distToSegment(x, y, 610, 318, 695, 318) < 9) {
      col = [72, 78, 86, 255];
    }

    // Leather saddle (centered around 400, 384)
    if (Math.hypot((x - 404) / 56, (y - 384) / 18) < 1) {
      col = [92, 54, 34, 255];
    }

    // Chainring & crank
    const crankD = Math.hypot(x - 488, y - 620);
    if (crankD < 34) {
      col = [132, 138, 148, 255];
    }

    return col;
  });
}

// Sample 2: Pixel-aligned microscopic fluorescence-style photo for Plant Cell (1024x1024)
function createPlantCellPhotoBase64(): string {
  return renderProceduralPng(256, (px, py, size) => {
    const x = (px / size) * 1024;
    const y = (py / size) * 1024;

    // Microscopy dark emerald-teal illuminated slide
    let col: Rgba = [18, 42, 38, 255];

    // Cell wall outer rounded box (x: 240..784, y: 210..814)
    const dx = Math.max(240 - x, 0, x - 784);
    const dy = Math.max(210 - y, 0, y - 814);
    const boxDist = Math.hypot(dx, dy);

    if (boxDist < 54) {
      col = [56, 128, 72, 255]; // thick green wall
    }
    if (x > 258 && x < 766 && y > 228 && y < 796) {
      const glow = Math.sin(x * 0.03) * Math.cos(y * 0.03) * 10;
      col = [132 + glow, 208 + glow, 146 + glow, 255]; // glowing cytoplasm
    }

    // Large central vacuole (ellipse at 570, 560, rx=145, ry=155)
    const vacD = Math.hypot((x - 570) / 145, (y - 560) / 155);
    if (vacD < 1) {
      col = mixColor(col, [120, 212, 242, 255], 0.72 * (1 - vacD * 0.25));
    }

    // Nucleus (circle at 385, 390, r=78)
    const nucD = Math.hypot(x - 385, y - 390);
    if (nucD < 78) {
      col = [148, 86, 198, 255];
      if (nucD < 28) {
        col = [96, 44, 146, 255];
      }
    }

    // Chloroplasts (bright chlorophyll ovals)
    const chloroplasts: [number, number][] = [
      [645, 315],
      [690, 390],
      [350, 680],
    ];
    for (const [cx, cy] of chloroplasts) {
      const cd = Math.hypot((x - cx) / 48, (y - cy) / 26);
      if (cd < 1) {
        col = [38, 178, 74, 255];
      }
    }

    // Mitochondria (warm amber-coral ovals)
    const mitos: [number, number][] = [
      [355, 555],
      [635, 745],
    ];
    for (const [mx, my] of mitos) {
      const md = Math.hypot((x - mx) / 44, (y - my) / 22);
      if (md < 1) {
        col = [232, 128, 62, 255];
      }
    }

    return col;
  });
}

const BICYCLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" fill="#ffffff" fill-opacity="0"/>
  <g id="wheels">
    <circle cx="300" cy="620" r="125" fill="none" stroke="#2c3340" stroke-width="24"/>
    <circle cx="300" cy="620" r="108" fill="none" stroke="#b9c3d0" stroke-width="8"/>
    <g stroke="#9ca8b8" stroke-width="3">
      <line x1="300" y1="512" x2="300" y2="728"/>
      <line x1="192" y1="620" x2="408" y2="620"/>
      <line x1="224" y1="544" x2="376" y2="696"/>
      <line x1="376" y1="544" x2="224" y2="696"/>
    </g>
    <circle cx="300" cy="620" r="16" fill="#525f72"/>

    <circle cx="724" cy="620" r="125" fill="none" stroke="#2c3340" stroke-width="24"/>
    <circle cx="724" cy="620" r="108" fill="none" stroke="#b9c3d0" stroke-width="8"/>
    <g stroke="#9ca8b8" stroke-width="3">
      <line x1="724" y1="512" x2="724" y2="728"/>
      <line x1="616" y1="620" x2="832" y2="620"/>
      <line x1="648" y1="544" x2="800" y2="696"/>
      <line x1="800" y1="544" x2="648" y2="696"/>
    </g>
    <circle cx="724" cy="620" r="16" fill="#525f72"/>
  </g>
  <g id="drivetrain">
    <path d="M 300 604 L 488 586 L 488 654 L 300 636 Z" fill="none" stroke="#57606f" stroke-width="6" stroke-dasharray="10 6"/>
    <circle cx="488" cy="620" r="34" fill="#d8dee8" stroke="#475569" stroke-width="7"/>
    <line x1="488" y1="620" x2="520" y2="684" stroke="#334155" stroke-width="10" stroke-linecap="round"/>
    <rect x="502" y="676" width="46" height="16" rx="6" fill="#1e293b"/>
  </g>
  <g id="frame" stroke="#dc2626" stroke-width="22" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <line x1="300" y1="620" x2="488" y2="620"/>
    <line x1="300" y1="620" x2="412" y2="420"/>
    <line x1="488" y1="620" x2="412" y2="420"/>
    <line x1="412" y1="420" x2="668" y2="405"/>
    <line x1="488" y1="620" x2="668" y2="405"/>
    <line x1="668" y1="405" x2="724" y2="620"/>
    <line x1="668" y1="405" x2="650" y2="322"/>
  </g>
  <g id="controls">
    <path d="M 605 322 Q 650 302 698 320" fill="none" stroke="#334155" stroke-width="16" stroke-linecap="round"/>
    <rect x="596" y="312" width="32" height="18" rx="8" fill="#1e293b"/>
    <circle cx="678" cy="306" r="14" fill="#f59e0b" stroke="#92400e" stroke-width="4"/>
    <path d="M 352 388 Q 406 364 462 384 Q 442 404 360 398 Z" fill="#7c4a2d" stroke="#451a03" stroke-width="5"/>
    <line x1="412" y1="420" x2="408" y2="394" stroke="#94a3b8" stroke-width="12" stroke-linecap="round"/>
  </g>
  <g id="basket">
    <path d="M 706 320 L 814 320 L 800 412 L 716 412 Z" fill="#d99b52" stroke="#8a541d" stroke-width="7" stroke-linejoin="round"/>
    <line x1="712" y1="350" x2="808" y2="350" stroke="#8a541d" stroke-width="4"/>
    <line x1="714" y1="380" x2="804" y2="380" stroke="#8a541d" stroke-width="4"/>
    <line x1="742" y1="320" x2="746" y2="412" stroke="#8a541d" stroke-width="4"/>
    <line x1="776" y1="320" x2="772" y2="412" stroke="#8a541d" stroke-width="4"/>
  </g>
  <g id="leaders" stroke="#64748b" stroke-width="2.5" fill="none">
    <line x1="365" y1="376" x2="265" y2="290"/>
    <line x1="540" y1="412" x2="520" y2="275"/>
    <line x1="650" y1="308" x2="660" y2="220"/>
    <line x1="686" y1="296" x2="775" y2="245"/>
    <line x1="812" y1="365" x2="880" y2="365"/>
    <line x1="810" y1="620" x2="878" y2="620"/>
    <line x1="524" y1="696" x2="555" y2="825"/>
    <line x1="415" y1="646" x2="395" y2="825"/>
    <line x1="184" y1="620" x2="132" y2="620"/>
  </g>
  <g id="labels" font-family="Saans, 'Helvetica Neue', Helvetica, Arial, sans-serif" font-size="28" font-weight="600" fill="#1e293b">
    <text x="155" y="282">Saddle</text>
    <text x="468" y="264">Frame</text>
    <text x="582" y="206">Handlebar</text>
    <text x="786" y="248">Bell</text>
    <text x="888" y="374">Basket</text>
    <text x="842" y="628">Front wheel</text>
    <text x="520" y="858">Pedal</text>
    <text x="348" y="858">Chain</text>
    <text x="26" y="628">Rear wheel</text>
  </g>
</svg>`;

const PLANT_CELL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" fill="#ffffff" fill-opacity="0"/>
  <g id="cell-structure">
    <rect x="240" y="210" width="544" height="604" rx="64" fill="#5fb46b" stroke="#2f6f3b" stroke-width="14"/>
    <rect x="264" y="234" width="496" height="556" rx="48" fill="#d9f4d5" stroke="#3c914b" stroke-width="6"/>
    <ellipse cx="570" cy="560" rx="145" ry="155" fill="#9be4fa" stroke="#2b93b8" stroke-width="7"/>
    <circle cx="385" cy="390" r="78" fill="#c084fc" stroke="#7e22ce" stroke-width="7"/>
    <circle cx="385" cy="390" r="28" fill="#6b21a8"/>
    <g id="chloroplasts" fill="#22c55e" stroke="#15803d" stroke-width="5">
      <ellipse cx="645" cy="315" rx="48" ry="26" transform="rotate(-12 645 315)"/>
      <ellipse cx="690" cy="390" rx="44" ry="24" transform="rotate(24 690 390)"/>
      <ellipse cx="350" cy="680" rx="48" ry="26" transform="rotate(14 350 680)"/>
    </g>
    <g id="mitochondria" fill="#fb923c" stroke="#c2410c" stroke-width="5">
      <ellipse cx="355" cy="555" rx="44" ry="22" transform="rotate(-18 355 555)"/>
      <ellipse cx="635" cy="745" rx="44" ry="22" transform="rotate(8 635 745)"/>
    </g>
    <g id="ribosomes" fill="#475569">
      <circle cx="485" cy="312" r="7"/>
      <circle cx="515" cy="336" r="7"/>
      <circle cx="492" cy="358" r="7"/>
      <circle cx="315" cy="485" r="7"/>
      <circle cx="335" cy="500" r="7"/>
      <circle cx="445" cy="725" r="7"/>
    </g>
  </g>
  <g id="leaders" stroke="#64748b" stroke-width="2.5" fill="none">
    <line x1="248" y1="275" x2="165" y2="230"/>
    <line x1="270" y1="330" x2="168" y2="330"/>
    <line x1="330" y1="400" x2="168" y2="430"/>
    <line x1="315" y1="555" x2="178" y2="560"/>
    <line x1="308" y1="688" x2="175" y2="700"/>
    <line x1="688" y1="305" x2="825" y2="270"/>
    <line x1="705" y1="540" x2="825" y2="540"/>
    <line x1="518" y1="334" x2="825" y2="395"/>
    <line x1="720" y1="715" x2="825" y2="715"/>
  </g>
  <g id="labels" font-family="Saans, 'Helvetica Neue', Helvetica, Arial, sans-serif" font-size="26" font-weight="600" fill="#1e293b">
    <text x="36" y="236">Cell wall</text>
    <text x="16" y="338">Cell membrane</text>
    <text x="58" y="438">Nucleus</text>
    <text x="20" y="568">Mitochondrion</text>
    <text x="34" y="708">Chloroplast</text>
    <text x="836" y="278">Cytoplasm</text>
    <text x="836" y="402">Ribosome</text>
    <text x="836" y="548">Vacuole</text>
    <text x="836" y="722">Cell energy</text>
  </g>
</svg>`;

const ROCKET_DOODLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" fill="#ffffff" fill-opacity="0"/>
  <g id="stars" fill="#fbbf24">
    <polygon points="210,220 222,252 256,252 228,272 238,304 210,285 182,304 192,272 164,252 198,252"/>
    <polygon points="810,280 820,305 846,305 825,321 833,346 810,331 787,346 795,321 774,305 800,305"/>
    <circle cx="240" cy="720" r="14" fill="#a78bfa"/>
    <circle cx="805" cy="680" r="18" fill="#38bdf8"/>
  </g>
  <g id="rocket">
    <path d="M 512 165 C 585 255 612 390 612 585 L 412 585 C 412 390 439 255 512 165 Z" fill="#f8fafc" stroke="#1e293b" stroke-width="12" stroke-linejoin="round"/>
    <path d="M 512 165 C 555 218 578 270 590 315 L 434 315 C 446 270 469 218 512 165 Z" fill="#ef4444" stroke="#1e293b" stroke-width="12" stroke-linejoin="round"/>
    <circle cx="512" cy="425" r="64" fill="#38bdf8" stroke="#1e293b" stroke-width="12"/>
    <circle cx="494" cy="407" r="18" fill="#e0f2fe"/>
    <path d="M 412 495 L 312 625 L 412 615 Z" fill="#f97316" stroke="#1e293b" stroke-width="12" stroke-linejoin="round"/>
    <path d="M 612 495 L 712 625 L 612 615 Z" fill="#f97316" stroke="#1e293b" stroke-width="12" stroke-linejoin="round"/>
    <rect x="442" y="585" width="140" height="58" rx="14" fill="#475569" stroke="#1e293b" stroke-width="10"/>
    <path d="M 458 643 Q 512 830 566 643 Q 512 735 458 643 Z" fill="#f59e0b" stroke="#ea580c" stroke-width="8"/>
    <path d="M 480 643 Q 512 765 544 643 Z" fill="#fef08a"/>
    <rect x="470" y="520" width="84" height="36" rx="8" fill="#3b82f6" stroke="#1e293b" stroke-width="6"/>
    <polygon points="512,526 516,536 527,536 518,542 522,552 512,546 502,552 506,542 497,536 508,536" fill="#fde047"/>
  </g>
  <g id="leaders" stroke="#64748b" stroke-width="2.5" fill="none">
    <line x1="560" y1="225" x2="700" y2="195"/>
    <line x1="576" y1="425" x2="720" y2="425"/>
    <line x1="676" y1="585" x2="768" y2="585"/>
    <line x1="556" y1="735" x2="705" y2="765"/>
    <line x1="470" y1="538" x2="265" y2="515"/>
    <line x1="358" y1="575" x2="255" y2="615"/>
  </g>
  <g id="labels" font-family="Saans, 'Helvetica Neue', Helvetica, Arial, sans-serif" font-size="28" font-weight="700" fill="#1e293b">
    <text x="712" y="204">Nose cone</text>
    <text x="732" y="434">Astronaut window</text>
    <text x="778" y="594">Right fin</text>
    <text x="716" y="774">Rocket flame</text>
    <text x="96" y="522">Star badge</text>
    <text x="112" y="624">Left fin</text>
  </g>
</svg>`;

let cachedSamples: DevStageSample[] | null = null;

export function getDevSamples(): DevStageSample[] {
  if (cachedSamples) {
    return cachedSamples;
  }

  const samples: DevStageSample[] = [
    {
      meta: {
        id: "red-bicycle",
        name: "Red Bicycle (X-Ray)",
        emoji: "🚲",
        mode: "xray" as ExperienceMode,
        description: "Labeled F13-style bicycle SVG + pixel-aligned X-Ray photo",
        hasPhoto: true,
        defaultQuestion: "How does a bicycle move when I push the pedals?",
      },
      subject: "a red bicycle",
      svg: BICYCLE_SVG,
      photoBase64: createBicyclePhotoBase64(),
    },
    {
      meta: {
        id: "plant-cell",
        name: "Plant Cell (Diagram + X-Ray)",
        emoji: "🌿",
        mode: "diagram" as ExperienceMode,
        description: "Textbook plant cell SVG + aligned microscopy X-Ray layer",
        hasPhoto: true,
        defaultQuestion: "How do plants make food from sunlight?",
      },
      subject: "a labelled plant cell",
      svg: PLANT_CELL_SVG,
      photoBase64: createPlantCellPhotoBase64(),
    },
    {
      meta: {
        id: "space-rocket",
        name: "Space Rocket (Doodle)",
        emoji: "🚀",
        mode: "doodle" as ExperienceMode,
        description: "Kid rocket drawing turned into crisp labeled vector art",
        hasPhoto: false,
        defaultQuestion: "How does my rocket blast off into outer space?",
      },
      subject: "a space rocket drawing",
      svg: ROCKET_DOODLE_SVG,
    },
  ];

  cachedSamples = samples;
  return samples;
}

export function getDevSampleById(id: string): DevStageSample | undefined {
  return getDevSamples().find((sample) => sample.meta.id === id);
}
