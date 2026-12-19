// A complete example: a tiny Node server that hands session tokens to its page.
//
//   SESHBIRD_AVATAR_KEY=sbk_... SESHBIRD_AVATAR_FACE=<face id> node examples/server.mjs
//   open http://localhost:3000
//
// Node 18+, no dependencies.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const API = process.env.SESHBIRD_AVATAR_URL || "https://avatarapi.seshbird.com";
const KEY = process.env.SESHBIRD_AVATAR_KEY;
const FACE = process.env.SESHBIRD_AVATAR_FACE;
if (!KEY || !FACE) throw new Error("set SESHBIRD_AVATAR_KEY and SESHBIRD_AVATAR_FACE");

async function sessionToken(mode) {
  const r = await fetch(`${API}/v1/sessions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      avatar_id: FACE,
      mode,
      max_session_seconds: 300,
      system_prompt: "You are a friendly interviewer. One short question at a time.",
    }),
  });
  const body = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.error), { status: r.status });
  return body.session_token;
}

createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url.startsWith("/avatar-session")) {
      const mode = new URL(req.url, "http://x").searchParams.get("mode") === "managed" ? "managed" : "talk";
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ session_token: await sessionToken(mode) }));
    }
    if (req.url === "/sdk.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      return res.end(await readFile(new URL("../src/seshbird-avatar.js", import.meta.url)));
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(await readFile(new URL("./index.html", import.meta.url)));
  } catch (e) {
    res.writeHead(e.status || 500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: e.message }));
  }
}).listen(3000, () => console.log("http://localhost:3000"));
