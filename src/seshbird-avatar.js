// Seshbird avatar API: the browser SDK (https://avatarapi.seshbird.com).
//
// Shaped like the parts of Anam's JS SDK the Seshbird apps use, so switching is an
// import change:
//
//   import { createClient, AvatarEvent } from "@seshbird/avatar-sdk";
//   const client = createClient(sessionToken);          // token from POST /v1/auth/session-token
//   client.addListener(AvatarEvent.CONNECTION_CLOSED, () => ...);
//   client.addListener(AvatarEvent.MESSAGE_HISTORY_UPDATED, (messages) => ...);
//   await client.streamToVideoElement("video-id");     // face and voice play in the <video>
//   await client.talk("Tell me about yourself.");      // talk sessions: say text in the face's voice
//   const s = client.createAgentAudioInputStream({ encoding: "pcm_s16le", sampleRate: 24000, channels: 1 });
//   s.sendAudioChunk(pcm); s.endSequence();             // passthrough sessions: say our audio
//   client.interruptPersona();
//   await client.stopStreaming();
//
// The session token says which server to connect to, so there is nothing else to set.
//
// How it plays: the server sends video in chunks of about a second, each with the exact
// audio it was lip-synced to. Frames are drawn to a canvas and the audio is scheduled on
// the same AudioContext clock, so they stay in step. The canvas and audio are combined
// into one MediaStream on the <video> element, which therefore has a real audio track
// (anything that measures the element's audio keeps working).

export const AvatarEvent = Object.freeze({
  CONNECTION_ESTABLISHED: "CONNECTION_ESTABLISHED",
  CONNECTION_CLOSED: "CONNECTION_CLOSED",
  VIDEO_PLAY_STARTED: "VIDEO_PLAY_STARTED",
  MESSAGE_HISTORY_UPDATED: "MESSAGE_HISTORY_UPDATED",
  TALK_STARTED: "TALK_STARTED",
  TALK_ENDED: "TALK_ENDED",
  STATUS: "STATUS",
  ERROR: "ERROR",
});
/** Same names, for code written against Anam's SDK. */
export const AnamEvent = AvatarEvent;

const MAGIC = 0x31414253; // "SBA1" little-endian
const KIND_AGENT_AUDIO = 0x01;
const KIND_MIC_AUDIO = 0x02;
const LEAD = 0.06; // seconds between a chunk arriving and it playing at the earliest

/** Reads the public part of a session token (where to connect, when it expires). */
export function tokenInfo(token) {
  const m = /^sbav_([A-Za-z0-9_-]+)\./.exec(token || "");
  if (!m) throw new Error("not a Seshbird avatar session token");
  const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
  const json = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
  return { sessionId: json.sid, url: json.url, expiresAt: new Date(json.exp * 1000) };
}

export function createClient(sessionToken, options = {}) {
  return new AvatarClient(sessionToken, options);
}

/** Parses one video chunk: header, JPEG frames and the PCM16 audio. */
export function parseChunk(buf) {
  const view = new DataView(buf);
  if (buf.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error("not a chunk");
  const n = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  let pos = 8 + n;
  const frames = [];
  for (const size of header.frame_sizes) {
    frames.push(new Uint8Array(buf, pos, size));
    pos += size;
  }
  // Copy: Int16Array needs an even byte offset.
  const pcm = new Int16Array(buf.slice(pos, pos + header.pcm_bytes));
  return { header, frames, pcm };
}

export class AvatarClient {
  constructor(sessionToken, options = {}) {
    this.token = sessionToken;
    this.info = tokenInfo(sessionToken);
    this.options = options;
    this.listeners = new Map();
    this.closed = false;
    this.muted = !!options.disableInputAudio;
    this.queue = []; // scheduled chunks: { start, dur, bitmaps, speech, sources }
    this.nextStart = 0;
    this.lastSpeech = false;
    this.dropSpeech = false; // after an interrupt, until the server confirms it
    this.activeLines = new Set();
    this.quietUntil = 0;
    this.timers = new Set();
    this.decoding = Promise.resolve();
    this.agentStream = null;
  }

  // ---------- events ----------

  addListener(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
  }

  removeListener(event, fn) {
    this.listeners.get(event)?.delete(fn);
  }

  emit(event, ...args) {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        fn(...args);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // ---------- connecting ----------

  /** Connects and shows the face in a <video> element (by ID or element). */
  async streamToVideoElement(target) {
    const video = typeof target === "string" ? document.getElementById(target) : target;
    if (!video) throw new Error("video element not found");
    this.video = video;
    this.ac = new AudioContext();
    await this.ac.resume().catch(() => {});
    this.dest = this.ac.createMediaStreamDestination();
    this.canvas = document.createElement("canvas");
    this.g = this.canvas.getContext("2d");

    const base = this.options.baseUrl || this.info.url;
    const url = base.replace(/^http/, "ws").replace(/\/$/, "") + "/v1/sessions/stream";
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    const ready = new Promise((resolve, reject) => {
      this._ready = { resolve, reject };
    });
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: this.token }));
    ws.onmessage = (e) => this.onMessage(e.data);
    ws.onerror = () => this._ready?.reject(new Error("could not connect to the avatar server"));
    ws.onclose = (e) => {
      this._ready?.reject(new Error(this.lastError || "the avatar session closed"));
      this.shutdown(e.reason || this.closeReason || "closed");
    };
    await ready;
    return video;
  }

  onMessage(data) {
    if (data instanceof ArrayBuffer) {
      this.onChunk(data);
      return;
    }
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    switch (m.type) {
      case "status":
        this.emit(AvatarEvent.STATUS, m.message);
        break;
      case "ready":
        this.onReady(m);
        break;
      case "history":
        this.emit(AvatarEvent.MESSAGE_HISTORY_UPDATED, m.messages);
        break;
      case "interrupted":
        this.dropSpeech = false;
        break;
      case "error":
        this.lastError = m.message;
        this.emit(AvatarEvent.ERROR, m.message);
        break;
      case "closed":
        this.closeReason = m.reason;
        break;
    }
  }

  onReady(m) {
    this.meta = m;
    this.fps = m.fps;
    this.canvas.width = m.width;
    this.canvas.height = m.height;
    this.g.fillStyle = "#111";
    this.g.fillRect(0, 0, m.width, m.height);
    const tracks = [...this.canvas.captureStream(m.fps).getVideoTracks(), ...this.dest.stream.getAudioTracks()];
    this.video.srcObject = new MediaStream(tracks);
    this.video.play().then(
      () => this.emit(AvatarEvent.VIDEO_PLAY_STARTED),
      () => {},
    );
    this.raf = requestAnimationFrame(() => this.draw());
    if (m.mode === "managed" && !this.options.disableInputAudio) {
      this.startMic().catch((e) => this.emit(AvatarEvent.ERROR, "Microphone: " + e.message));
    }
    this.emit(AvatarEvent.CONNECTION_ESTABLISHED, m);
    this._ready?.resolve();
    this._ready = null;
  }

  // ---------- playing chunks ----------

  onChunk(buf) {
    let chunk;
    try {
      chunk = parseChunk(buf);
    } catch {
      return;
    }
    // Decode in arrival order, then schedule.
    this.decoding = this.decoding
      .then(async () => {
        const bitmaps = await Promise.all(chunk.frames.map((f) => createImageBitmap(new Blob([f], { type: "image/jpeg" }))));
        this.schedule(chunk.header, bitmaps, chunk.pcm);
      })
      .catch(() => {});
  }

  schedule(h, bitmaps, pcm) {
    if (this.closed) return bitmaps.forEach((b) => b.close());
    if (h.speech && this.dropSpeech) return bitmaps.forEach((b) => b.close());
    const now = this.ac.currentTime;
    let start = Math.max(now + LEAD, this.nextStart);
    if (h.speech && !this.lastSpeech) {
      // Speech starts now: drop the idle video queued ahead of it.
      this.queue = this.queue.filter((e) => {
        if (e.start <= now) return true;
        e.bitmaps.forEach((b) => b.close());
        return false;
      });
      start = now + LEAD;
    }
    const dur = bitmaps.length / h.fps;
    const entry = { start, dur, bitmaps, speech: h.speech, sources: [] };
    if (h.speech && pcm.length) {
      const ab = this.ac.createBuffer(1, pcm.length, h.sample_rate);
      const ch = ab.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = this.ac.createBufferSource();
      src.buffer = ab;
      src.connect(this.dest);
      src.start(start);
      entry.sources.push(src);
    }
    for (const ev of h.events || []) this.at(start + ev.at, () => this.onLineEvent(ev));
    this.queue.push(entry);
    this.nextStart = start + dur;
    this.lastSpeech = h.speech;
  }

  /** Runs fn when the audio clock reaches time t. */
  at(t, fn) {
    const id = setTimeout(
      () => {
        this.timers.delete(id);
        fn();
      },
      Math.max(0, (t - this.ac.currentTime) * 1000),
    );
    this.timers.add(id);
  }

  onLineEvent(ev) {
    if (ev.type === "line_start") {
      this.activeLines.add(ev.id);
      this.emit(AvatarEvent.TALK_STARTED, ev.id);
    } else if (ev.type === "line_end" && this.activeLines.delete(ev.id)) {
      this.quietUntil = this.ac.currentTime + 0.4;
      this.emit(AvatarEvent.TALK_ENDED, ev.id);
    }
  }

  draw() {
    if (this.closed) return;
    const t = this.ac.currentTime;
    // Drop finished chunks, keeping the last one so its final frame stays on screen.
    while (this.queue.length > 1 && this.queue[1].start <= t) {
      this.queue.shift().bitmaps.forEach((b) => b.close());
    }
    const e = this.queue[0];
    if (e && e.start <= t) {
      const i = Math.min(e.bitmaps.length - 1, Math.floor((t - e.start) * this.fps));
      if (e !== this.drawnEntry || i !== this.drawnIndex) {
        this.g.drawImage(e.bitmaps[i], 0, 0, this.canvas.width, this.canvas.height);
        this.drawnEntry = e;
        this.drawnIndex = i;
      }
    }
    this.raf = requestAnimationFrame(() => this.draw());
  }

  // ---------- speaking ----------

  /** Says text in the session's voice (talk and managed sessions). */
  async talk(text) {
    this.send({ type: "talk", text: String(text) });
  }

  /** Stops the face mid-line and drops anything queued. */
  interruptPersona() {
    this.send({ type: "interrupt" });
    this.dropSpeech = true;
    const now = this.ac?.currentTime ?? 0;
    for (const e of this.queue) {
      if (!e.speech) continue;
      for (const s of e.sources) {
        try {
          s.stop();
        } catch {
          /* not started */
        }
      }
      if (e.start > now) e.bitmaps.forEach((b) => b.close());
    }
    this.queue = this.queue.filter((e) => e.start <= now);
    this.nextStart = now;
    this.lastSpeech = false;
    for (const id of this.activeLines) this.emit(AvatarEvent.TALK_ENDED, id);
    this.activeLines.clear();
    this.agentStream = null;
  }

  /** Audio for the face to say (passthrough sessions), Anam-style. */
  createAgentAudioInputStream({ encoding = "pcm_s16le", sampleRate = 24000, channels = 1 } = {}) {
    if (encoding !== "pcm_s16le" || channels !== 1) throw new Error("only mono pcm_s16le audio is supported");
    const client = this;
    const stream = {
      open: false,
      sendAudioChunk(chunk) {
        const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk.buffer ?? chunk, chunk.byteOffset ?? 0, chunk.byteLength);
        if (!stream.open) {
          client.send({ type: "agent_audio_start", sample_rate: sampleRate });
          stream.open = true;
        }
        const msg = new Uint8Array(bytes.byteLength + 1);
        msg[0] = KIND_AGENT_AUDIO;
        msg.set(bytes, 1);
        client.ws?.readyState === WebSocket.OPEN && client.ws.send(msg);
      },
      endSequence() {
        if (!stream.open) return;
        client.send({ type: "agent_audio_end" });
        stream.open = false;
      },
    };
    return stream;
  }

  // ---------- listening (managed sessions) ----------

  async startMic() {
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const ctx = new AudioContext();
    this.micCtx = ctx;
    const src = ctx.createMediaStreamSource(this.mic);
    const code = `
      class Down extends AudioWorkletProcessor {
        constructor() { super(); this.ratio = sampleRate / 16000; this.pos = 0; this.out = []; }
        process(inputs) {
          const x = inputs[0][0];
          if (!x) return true;
          while (this.pos < x.length) {
            const i = Math.floor(this.pos), f = this.pos - i;
            const a = x[i], b = i + 1 < x.length ? x[i + 1] : a;
            const s = Math.max(-1, Math.min(1, a + (b - a) * f));
            this.out.push(s < 0 ? s * 0x8000 : s * 0x7fff);
            this.pos += this.ratio;
          }
          this.pos -= x.length;
          if (this.out.length >= 1600) { this.port.postMessage(Int16Array.from(this.out)); this.out = []; }
          return true;
        }
      }
      registerProcessor("seshbird-down", Down);`;
    const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(ctx, "seshbird-down");
    node.port.onmessage = (e) => {
      // Half duplex: while the face talks (and just after), the mic is not sent, so the
      // face never hears itself.
      if (this.muted || this.activeLines.size || (this.ac && this.ac.currentTime < this.quietUntil)) return;
      const pcm = new Uint8Array(e.data.buffer);
      const msg = new Uint8Array(pcm.byteLength + 1);
      msg[0] = KIND_MIC_AUDIO;
      msg.set(pcm, 1);
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(msg);
    };
    src.connect(node);
  }

  muteInputAudio() {
    this.muted = true;
    this.send({ type: "mute", muted: true });
  }

  unmuteInputAudio() {
    this.muted = false;
    this.send({ type: "mute", muted: false });
  }

  // ---------- closing ----------

  send(obj) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  async stopStreaming() {
    this.send({ type: "stop" });
    this.ws?.close();
    this.shutdown("stopped");
  }

  shutdown(reason) {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.raf);
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    for (const e of this.queue) e.bitmaps.forEach((b) => b.close());
    this.queue = [];
    this.mic?.getTracks().forEach((t) => t.stop());
    this.micCtx?.close().catch(() => {});
    this.ac?.close().catch(() => {});
    if (this.video) this.video.srcObject = null;
    this.emit(AvatarEvent.CONNECTION_CLOSED, reason);
  }
}
