// Live WebSocket link to /ws/kid.
// One socket for the whole app: explore pipeline events, streamed Gradium
// speech (PCM chunks) and live speech-to-text. Every feature falls back to
// the HTTP routes when the socket is not open.

type Msg = { type: string; [k: string]: unknown };
type Listener = (m: Msg) => void;

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let opening: Promise<boolean> | null = null;
let retry = 0;
export let liveSessionId = "";

function url(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws/kid`;
}

export function liveOpen(): boolean {
  return socket?.readyState === WebSocket.OPEN;
}

/** Opens the socket (once). Resolves true when it is ready, false after the timeout. */
export function connectLive(timeoutMs = 2500): Promise<boolean> {
  if (liveOpen()) return Promise.resolve(true);
  if (opening) return opening;
  opening = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      opening = null;
      resolve(ok);
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(url());
    } catch {
      finish(false);
      return;
    }
    socket = ws;
    const timer = setTimeout(() => finish(false), timeoutMs);
    ws.onmessage = (e) => {
      let m: Msg;
      try {
        m = JSON.parse(String(e.data)) as Msg;
      } catch {
        return;
      }
      if (m.type === "ready") {
        liveSessionId = String(m.sessionId ?? "");
        retry = 0;
        clearTimeout(timer);
        finish(true);
      }
      listeners.forEach((fn) => fn(m));
    };
    ws.onclose = () => {
      clearTimeout(timer);
      finish(false);
      if (socket === ws) socket = null;
      listeners.forEach((fn) => fn({ type: "closed" }));
      // Quiet reconnect with backoff
      const wait = Math.min(15000, 800 * 2 ** retry++);
      setTimeout(() => void connectLive(), wait);
    };
    ws.onerror = () => undefined;
  });
  return opening;
}

export function onLive(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function sendLive(msg: Msg): boolean {
  if (!liveOpen()) return false;
  socket!.send(JSON.stringify(msg));
  return true;
}

export function newTurnId(): string {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---------------------------------------------------------------------------
// Streamed speech player (PCM 16-bit mono, schedule each chunk on WebAudio)
// ---------------------------------------------------------------------------

let ctx: AudioContext | null = null;
function audioCtx(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}
// Browsers need a gesture before audio can play: unlock on the first tap.
if (typeof window !== "undefined") {
  const unlock = () => {
    const c = audioCtx();
    if (c && c.state === "suspended") void c.resume();
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
}

function b64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const len = bin.length - (bin.length % 2);
  const out = new Int16Array(len / 2);
  for (let i = 0, j = 0; i < len; i += 2, j++) out[j] = (bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8)) << 16 >> 16;
  return out;
}

let sayCounter = 0;
let activeSay: { id: string; sources: AudioBufferSourceNode[]; cancel: () => void } | null = null;

export function stopLiveSpeech(): void {
  if (!activeSay) return;
  const a = activeSay;
  activeSay = null;
  a.cancel();
  sendLive({ type: "say.stop" });
}

/**
 * Speaks text with the Gradium streaming voice.
 * Resolves "started" at the first sound, then calls onEnd when the voice stops.
 * Resolves "failed" when the socket or the voice is not available (caller falls back).
 */
export function sayLive(text: string, language: string, onEnd: () => void, voiceId?: string): Promise<"started" | "failed"> {
  stopLiveSpeech();
  const c = audioCtx();
  if (!c || !liveOpen()) return Promise.resolve("failed");
  if (c.state === "suspended") void c.resume();
  const id = `s${++sayCounter}`;
  return new Promise((resolve) => {
    let started = false;
    let ended = false;
    let next = 0;
    let lastEnd = 0;
    const sources: AudioBufferSourceNode[] = [];
    let endTimer = 0;
    const finishLater = () => {
      const left = Math.max(0, lastEnd - c.currentTime);
      endTimer = window.setTimeout(() => {
        if (activeSay?.id === id) activeSay = null;
        if (!ended) {
          ended = true;
          onEnd();
        }
      }, left * 1000 + 60);
    };
    const off = onLive((m) => {
      if (m.id !== id && m.type !== "closed") return;
      if (m.type === "audio") {
        if (activeSay?.id !== id) return;
        const pcm = b64ToInt16(String(m.pcm));
        if (!pcm.length) return;
        const rate = Number(m.rate) || 48000;
        const buf = c.createBuffer(1, pcm.length, rate);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768;
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        const at = Math.max(c.currentTime + 0.04, next);
        src.start(at);
        next = at + buf.duration;
        lastEnd = next;
        sources.push(src);
        if (!started) {
          started = true;
          resolve("started");
        }
      } else if (m.type === "audio.end") {
        off();
        if (!started) resolve("failed");
        else finishLater();
      } else if (m.type === "audio.fail" || m.type === "closed") {
        off();
        if (!started) {
          if (activeSay?.id === id) activeSay = null;
          resolve("failed");
        } else finishLater();
      }
    });
    activeSay = {
      id,
      sources,
      cancel: () => {
        off();
        clearTimeout(endTimer);
        sources.forEach((s) => {
          try {
            s.stop();
          } catch {
            /* already stopped */
          }
        });
        if (!started) resolve("failed");
        if (!ended) {
          ended = true;
          onEnd();
        }
      },
    };
    sendLive({ type: "say", id, text, language, ...(voiceId ? { voiceId } : {}) });
    // No first sound within 4 s: give up, the caller falls back to HTTP voice.
    setTimeout(() => {
      if (!started && activeSay?.id === id) {
        off();
        activeSay = null;
        sendLive({ type: "say.stop" });
        resolve("failed");
      }
    }, 4000);
  });
}

// ---------------------------------------------------------------------------
// Live microphone: 24 kHz PCM chunks to Gradium speech-to-text
// ---------------------------------------------------------------------------

function int16ToB64(a: Int16Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class LiveMic {
  onLevel: (v: number) => void = () => undefined;
  onText: (text: string, final: boolean) => void = () => undefined;
  private stream: MediaStream | null = null;
  private ac: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private pending: number[] = [];
  private off: (() => void) | null = null;
  private started = 0;
  private finalText: Promise<string> | null = null;

  async start(language: string): Promise<void> {
    if (!liveOpen()) throw new Error("live socket closed");
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ac = new AC();
    const src = this.ac.createMediaStreamSource(this.stream);
    this.node = this.ac.createScriptProcessor(4096, 1, 1);
    const ratio = this.ac.sampleRate / 24000;
    this.finalText = new Promise<string>((resolve) => {
      this.off = onLive((m) => {
        if (m.type === "heard") {
          const t = String(m.text ?? "");
          this.onText(t, Boolean(m.final));
          if (m.final) {
            this.off?.();
            resolve(t);
          }
        } else if (m.type === "closed") {
          this.off?.();
          resolve("");
        }
      });
    });
    sendLive({ type: "listen.start", language });
    this.started = performance.now();
    this.node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < input.length; i += 1) {
        const v = Math.abs(input[i]!);
        if (v > peak) peak = v;
      }
      this.onLevel(Math.min(1, peak * 1.6));
      // Downsample (simple average) to 24 kHz
      for (let pos = 0; pos + ratio <= input.length; pos += ratio) {
        let sum = 0;
        let n = 0;
        for (let k = Math.floor(pos); k < Math.floor(pos + ratio); k++) {
          sum += input[k]!;
          n++;
        }
        this.pending.push(n ? sum / n : 0);
      }
      // 80 ms chunks = 1920 samples
      while (this.pending.length >= 1920) {
        const chunk = this.pending.splice(0, 1920);
        const pcm = new Int16Array(chunk.length);
        for (let i = 0; i < chunk.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(chunk[i]! * 32767)));
        sendLive({ type: "listen.chunk", audio: int16ToB64(pcm) });
      }
    };
    src.connect(this.node);
    this.node.connect(this.ac.destination);
  }

  /** Stops the mic and waits for the final words (max 6 s). */
  async stop(): Promise<{ text: string; seconds: number }> {
    const seconds = (performance.now() - this.started) / 1000;
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ac?.close();
    if (this.pending.length) {
      const pcm = new Int16Array(this.pending.length);
      for (let i = 0; i < this.pending.length; i++) pcm[i] = Math.round(this.pending[i]! * 32767);
      sendLive({ type: "listen.chunk", audio: int16ToB64(pcm) });
      this.pending = [];
    }
    sendLive({ type: "listen.end" });
    const text = await Promise.race([
      this.finalText ?? Promise.resolve(""),
      new Promise<string>((r) => setTimeout(() => r(""), 6000)),
    ]);
    this.off?.();
    return { text: text.trim(), seconds };
  }
}

// ---------------------------------------------------------------------------
// Live explain: answered from the server's prefetch cache when possible
// ---------------------------------------------------------------------------

export function explainLive<T>(turnId: string, subject: string, part: string, depth: "basic" | "deep", language: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!liveOpen()) return reject(new Error("closed"));
    const off = onLive((m) => {
      if (m.type === "explained" && m.part === part && m.depth === depth) {
        off();
        clearTimeout(t);
        resolve(m.data as T);
      } else if (m.type === "error" && m.turnId === turnId && m.stage === "explain") {
        off();
        clearTimeout(t);
        reject(new Error(String(m.message ?? "explain failed")));
      } else if (m.type === "closed") {
        off();
        clearTimeout(t);
        reject(new Error("closed"));
      }
    });
    const t = setTimeout(() => {
      off();
      reject(new Error("timeout"));
    }, 25000);
    sendLive({ type: "explain", turnId, subject, part, depth, language });
  });
}
