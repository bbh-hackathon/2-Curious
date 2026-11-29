#!/usr/bin/env node
/**
 * Regenerates `doc/backend-architecture.gif` and `client/public/backend-architecture.gif`
 * directly from the live React `/workflow?capture=1` route so the hosted visualizer
 * and the repository GIF always stay 100% in sync (single source of truth).
 *
 * Usage: npm run build && npm run workflow:gif
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import WebSocket from "ws";

const PORT = 8097;
const CDP_PORT = 9227;
const TMP_DIR = path.resolve(".tmp-workflow-gif");
const FRAMES_DIR = path.join(TMP_DIR, "frames");
const CHROME_PROFILE = path.join(TMP_DIR, "chrome-profile");
const SWIFT_ENCODER = path.join(TMP_DIR, "encode.swift");
const DOC_GIF = path.resolve("doc/backend-architecture.gif");
const PUBLIC_GIF = path.resolve("client/public/backend-architecture.gif");

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const chromeBin = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chromeBin) {
  console.error(
    "Could not find Chrome/Chromium binary. Set CHROME_BIN=/path/to/chrome.",
  );
  process.exit(1);
}

if (!existsSync(path.resolve("server/dist/index.js")) || !existsSync(path.resolve("client/dist/index.html"))) {
  console.error("Build outputs missing. Run `npm run build` first.");
  process.exit(1);
}

rmSync(TMP_DIR, { recursive: true, force: true });
mkdirSync(FRAMES_DIR, { recursive: true });
mkdirSync(path.dirname(PUBLIC_GIF), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl, { maxPayload: 50 * 1024 * 1024 });
    await new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
    this.ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws?.close();
  }
}

const serverProc = spawn("node", ["server/dist/index.js"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(PORT),
    ESPRESSO_API_KEY: "",
    GEMINI_API_KEY: "",
    GRADIUM_API_KEY: "",
    CLICKHOUSE_URL: "",
    CLICKHOUSE_PASSWORD: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let chromeProc;
let cdp;

try {
  await waitForHttp(`http://127.0.0.1:${PORT}/healthz`);

  chromeProc = spawn(
    chromeBin,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${CHROME_PROFILE}`,
      "--window-size=1080,700",
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  const targetsRes = await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error("Could not find Chrome page target");
  }

  cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1080,
    height: 700,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await cdp.send("Page.navigate", {
    url: `http://127.0.0.1:${PORT}/workflow?capture=1`,
  });

  // Wait for React capture hook to mount
  await cdp.send("Runtime.evaluate", {
    expression: `new Promise((resolve, reject) => {
      const start = Date.now();
      const poll = () => {
        if (typeof window.__setWorkflowFrame === "function") resolve(true);
        else if (Date.now() - start > 10000) reject(new Error("Timed out waiting for __setWorkflowFrame"));
        else setTimeout(poll, 100);
      };
      poll();
    })`,
    awaitPromise: true,
  });
  await sleep(300);

  const ticks = [0.06, 0.18, 0.30, 0.42, 0.54, 0.66, 0.78, 0.90, 0.99];
  const manifest = [];
  let frameNum = 0;

  for (let phase = 0; phase < 8; phase++) {
    for (let i = 0; i < ticks.length; i++) {
      const t = ticks[i];
      await cdp.send("Runtime.evaluate", {
        expression: `window.__setWorkflowFrame(${phase}, ${t})`,
      });
      await sleep(30);
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
      });
      const fileName = `frame-${String(++frameNum).padStart(3, "0")}.png`;
      writeFileSync(path.join(FRAMES_DIR, fileName), Buffer.from(data, "base64"));
      const delay = i === ticks.length - 1 ? (phase === 7 ? 1.8 : 1.15) : 0.16;
      manifest.push({ file: fileName, delay });
    }
    console.log(`Captured workflow phase ${phase + 1}/8`);
  }

  writeFileSync(
    path.join(FRAMES_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );

  // Encode GIF via macOS native Swift ImageIO
  writeFileSync(
    SWIFT_ENCODER,
    `import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

struct FrameEntry: Decodable { let file: String; let delay: Double }

let framesDir = URL(fileURLWithPath: ${JSON.stringify(FRAMES_DIR)})
let outputURL = URL(fileURLWithPath: ${JSON.stringify(DOC_GIF)})
let entries = try JSONDecoder().decode([FrameEntry].self, from: try Data(contentsOf: framesDir.appendingPathComponent("manifest.json")))

let gifType = UTType.gif.identifier as CFString
guard let dest = CGImageDestinationCreateWithURL(outputURL as CFURL, gifType, entries.count, nil) else {
    fatalError("Failed to create GIF destination")
}
CGImageDestinationSetProperties(dest, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)

for entry in entries {
    guard let src = CGImageSourceCreateWithURL(framesDir.appendingPathComponent(entry.file) as CFURL, nil),
          let cgImg = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fatalError("Failed to load \\(entry.file)")
    }
    let props: [CFString: Any] = [
        kCGImagePropertyGIFDictionary: [
            kCGImagePropertyGIFDelayTime: entry.delay,
            kCGImagePropertyGIFUnclampedDelayTime: entry.delay
        ]
    ]
    CGImageDestinationAddImage(dest, cgImg, props as CFDictionary)
}
guard CGImageDestinationFinalize(dest) else { fatalError("Failed to finalize GIF") }
`,
  );

  const enc = spawnSync("swift", [SWIFT_ENCODER], { stdio: "inherit" });
  if (enc.status !== 0) {
    throw new Error("Swift ImageIO GIF encoding failed (macOS swift required).");
  }

  copyFileSync(DOC_GIF, PUBLIC_GIF);
  console.log(`Synced GIF to:\n  - ${DOC_GIF}\n  - ${PUBLIC_GIF}`);
} finally {
  cdp?.close();
  if (chromeProc) {
    const exitPromise = new Promise((resolve) => {
      chromeProc.once("exit", resolve);
      setTimeout(resolve, 2000);
    });
    chromeProc.kill("SIGTERM");
    await exitPromise;
  }
  serverProc?.kill("SIGTERM");
  rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
