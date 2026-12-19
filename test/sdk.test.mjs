import assert from "node:assert/strict";
import test from "node:test";
import { AnamEvent, AvatarEvent, createClient, parseChunk, tokenInfo } from "../src/seshbird-avatar.js";

const b64url = (s) => Buffer.from(s).toString("base64url");
const token = (payload) => `sbav_${b64url(JSON.stringify(payload))}.signature`;

test("tokenInfo reads where to connect", () => {
  const t = tokenInfo(token({ sid: "abc", url: "https://avatarapi.seshbird.com", exp: 1800000000 }));
  assert.equal(t.sessionId, "abc");
  assert.equal(t.url, "https://avatarapi.seshbird.com");
  assert.equal(t.expiresAt.getTime(), 1800000000 * 1000);
  assert.throws(() => tokenInfo("not-a-token"));
});

test("createClient accepts a token without connecting", () => {
  const c = createClient(token({ sid: "x", url: "http://localhost:8787", exp: 1 }), { disableInputAudio: true });
  assert.equal(c.info.url, "http://localhost:8787");
  assert.equal(AnamEvent, AvatarEvent);
});

test("parseChunk splits frames and audio", () => {
  const header = { seq: 1, speech: true, fps: 25, sample_rate: 16000, events: [], frame_sizes: [3, 2], pcm_bytes: 4 };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const buf = new Uint8Array(8 + head.length + 5 + 4);
  const v = new DataView(buf.buffer);
  v.setUint32(0, 0x31414253, true);
  v.setUint32(4, head.length, true);
  buf.set(head, 8);
  buf.set([1, 2, 3, 4, 5], 8 + head.length);
  v.setInt16(8 + head.length + 5, 1000, true);
  v.setInt16(8 + head.length + 7, -1000, true);
  const c = parseChunk(buf.buffer);
  assert.deepEqual([...c.frames[0]], [1, 2, 3]);
  assert.deepEqual([...c.frames[1]], [4, 5]);
  assert.deepEqual([...c.pcm], [1000, -1000]);
  assert.throws(() => parseChunk(new ArrayBuffer(4)));
});
