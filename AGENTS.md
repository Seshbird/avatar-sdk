# For coding agents

You are integrating the Seshbird avatar API (https://avatarapi.seshbird.com) into an app. The full API, in plain text: https://avatarapi.seshbird.com/llms.txt. Machine-readable spec: https://avatarapi.seshbird.com/openapi.json.

## Rules

1. The API key (`sbk_...`) lives on the server only, in an environment variable such as `SESHBIRD_AVATAR_KEY`. Never put it in browser code, a mobile app, or a repo.
2. The server asks for a session token (`POST /v1/sessions`) per session and passes only that to the browser. A token works once, for one session, and expires in at most 5 minutes. Ask for a new one each time.
3. The browser uses this package: `createClient(token).streamToVideoElement(videoOrId)`. Call it from a user gesture (a click) so the browser allows sound.
4. A face (`avatar_id`) must exist in the same account. Make one in the dashboard, or with `POST /v1/avatars` (multipart: `image`, `consent=true`, optional `name` and `id`). Only upload faces the user has the right to use. `consent=true` is a statement the user makes; don't set it on their behalf without asking.
5. Handle `AvatarEvent.CONNECTION_CLOSED`: sessions end at their time limit or when the account's minutes run out (`POST /v1/sessions` returns 402 when no minutes are left).

## Minimal integration

Server (Node, any framework):

```js
app.post("/avatar-session", async (req, res) => {
  const r = await fetch("https://avatarapi.seshbird.com/v1/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SESHBIRD_AVATAR_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ avatar_id: process.env.SESHBIRD_AVATAR_FACE, mode: "talk", max_session_seconds: 600 }),
  });
  if (!r.ok) return res.status(r.status).json(await r.json()); // {"error": "..."}
  const { session_token } = await r.json();
  res.json({ session_token });
});
```

Browser:

```js
import { createClient, AvatarEvent } from "@seshbird/avatar-sdk";
const { session_token } = await (await fetch("/avatar-session", { method: "POST" })).json();
const client = createClient(session_token);
client.addListener(AvatarEvent.CONNECTION_CLOSED, (reason) => showEnded(reason));
await client.streamToVideoElement(document.querySelector("video"));
await client.talk("Hello!");
```

## Choosing the mode

- `talk`: you decide what is said (your own LLM, a script). Call `client.talk(text)`.
- `passthrough`: you already have speech audio (your own TTS). Use `client.createAgentAudioInputStream({ sampleRate })`, then `sendAudioChunk(pcm16le)` and `endSequence()`.
- `managed`: the face holds the conversation. Pass `system_prompt` (and optionally `llm_model`, an OpenRouter model id) when asking for the token. Show `MESSAGE_HISTORY_UPDATED` as a transcript.

## Errors

The API returns `{"error": "message"}` with these statuses:

| Status | Meaning | What to do |
|---|---|---|
| 400 | Bad input | Fix the request and retry. |
| 401 | Bad or missing key | Don't retry. |
| 402 | Monthly minutes used up | Tell the user. |
| 404 | Unknown face, or a face from another account | Don't retry. |
| 409 | Face id already exists | Pick another id. |
| 415 | Not JSON | Send `Content-Type: application/json`. |
| 429 | Rate limited | Wait for `Retry-After` seconds. |
| 501 | Feature off on this server (e.g. voice cloning) | Don't retry. |
| 502 | A model provider failed | Retry later. |

The WebSocket sends `{"type": "error", "message"}` and then closes when a token is invalid, expired, already used, or the account is at its concurrent-session limit.

## Working on this repo

- `src/seshbird-avatar.js` is the whole SDK; `src/index.d.ts` must match it.
- Run `npm test` before committing. The wire protocol must match the server's; don't change message shapes here alone.
- Branches: work on a branch from `dev`, merge into `dev`; merge `dev` into `prod` only to release.
- Releases: bump `version` in package.json on `dev`, merge into `prod`, then `gh release create vX.Y.Z --target prod`. The workflow publishes to GitHub Packages. Write commits as `parz3val`, with no AI co-author lines.
