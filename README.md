# @seshbird/avatar-sdk

The browser SDK for the [Seshbird avatar API](https://avatarapi.seshbird.com): a live, lip-synced talking face in a `<video>` element. It can say text you send, play audio you send, or hold a spoken conversation on its own.

It has no dependencies, is a single ES module, and ships with TypeScript types.

## How it fits

```
your server ──(API key)──► POST /v1/sessions ──► session_token (single use, short-lived)
                                                      │
your web page ◄───────────────────────────────────────┘
   createClient(session_token).streamToVideoElement("face")
```

Your **API key stays on your server**. The browser only ever gets a session token, which works for one session, expires within minutes, and is capped at the length you asked for.

Access to the API is by invitation: sign up at https://avatarapi.seshbird.com/signup with an invite code, then make an API key and add a face from a photo in the dashboard.

## Install

Pick one.

```sh
# From GitHub (no token needed)
npm install github:Seshbird/avatar-sdk#v1.0.0

# From GitHub Packages (needs a GitHub token with read:packages)
echo "@seshbird:registry=https://npm.pkg.github.com" >> .npmrc
npm install @seshbird/avatar-sdk
```

Or without a build step:

```html
<script type="module">
  import { createClient } from "https://cdn.jsdelivr.net/gh/Seshbird/avatar-sdk@v1.0.0/src/seshbird-avatar.js";
</script>
```

## Quick start

**1. On your server**, ask for a session token for one of your faces:

```js
const r = await fetch("https://avatarapi.seshbird.com/v1/sessions", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.SESHBIRD_AVATAR_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ avatar_id: "your-face-id", mode: "talk", voice_id: "eleven:sarah" }),
});
const { session_token } = await r.json(); // send this to the browser
```

**2. In the browser**, open it:

```html
<video id="face" playsinline></video>
<script type="module">
  import { createClient, AvatarEvent } from "@seshbird/avatar-sdk";

  const client = createClient(sessionToken);
  client.addListener(AvatarEvent.STATUS, (m) => console.log(m)); // e.g. while a GPU starts
  client.addListener(AvatarEvent.CONNECTION_CLOSED, (reason) => console.log("ended:", reason));
  await client.streamToVideoElement("face"); // call from a click: browsers need a gesture for sound
  await client.talk("Hi! Thanks for joining. Shall we start?");
</script>
```

## Session modes

You choose the mode when you ask for the token (`mode` in `POST /v1/sessions`).

| Mode | You send | The face |
|---|---|---|
| `talk` | text with `client.talk(text)` | says it in the session's voice |
| `passthrough` | audio with `createAgentAudioInputStream` | lip-syncs your audio |
| `managed` | nothing: it uses the microphone | listens, answers with an LLM (your `system_prompt`), and speaks |

### Passthrough

```js
const stream = client.createAgentAudioInputStream({ encoding: "pcm_s16le", sampleRate: 24000, channels: 1 });
stream.sendAudioChunk(pcmBytes); // mono 16-bit little-endian, any rate from 8 to 48 kHz
stream.endSequence();            // the line is complete
```

### Managed (a conversation)

```js
client.addListener(AvatarEvent.MESSAGE_HISTORY_UPDATED, (messages) => {
  // [{ role: "persona" | "user", content: "..." }, ...]
});
client.muteInputAudio();   // stop sending the mic
client.unmuteInputAudio();
```

The microphone is not sent while the face is talking, so it never hears itself. The user can't talk over the face yet.

## API

| Call | What it does |
|---|---|
| `createClient(token, { disableInputAudio?, baseUrl? })` | Makes a client. The token says which server to connect to. |
| `client.streamToVideoElement(idOrElement)` | Connects and plays the face and its voice in the `<video>`. Resolves when the face is ready. |
| `client.talk(text)` | Says text (talk and managed sessions). |
| `client.createAgentAudioInputStream(opts)` | Streams your audio (passthrough). |
| `client.interruptPersona()` | Stops the current line and drops anything queued. |
| `client.muteInputAudio()`, `unmuteInputAudio()` | Mic on or off (managed). |
| `client.stopStreaming()` | Ends the session. Safe to call twice. |
| `client.addListener(event, fn)`, `removeListener` | Events below. |

| Event | Listener gets |
|---|---|
| `CONNECTION_ESTABLISHED` | session details: `fps`, `width`, `height`, `mode`, `session_limit_seconds` |
| `STATUS` | a progress message, for example while a GPU starts |
| `VIDEO_PLAY_STARTED` | nothing |
| `TALK_STARTED`, `TALK_ENDED` | the line id, at the moment the line starts and stops playing |
| `MESSAGE_HISTORY_UPDATED` | `[{ role, content }]` |
| `ERROR` | a message; the session may go on |
| `CONNECTION_CLOSED` | a reason: `ended`, `stopped`, `session_limit`, `client_left`, `face_error`, `error` |

### Coming from Anam

The client copies the Anam JS SDK calls most apps use (`createClient`, `streamToVideoElement`, `talk`, `createAgentAudioInputStream`, `interruptPersona`, `stopStreaming`, `muteInputAudio`) and its event names. `AnamEvent` is exported as an alias. On your server, `POST /v1/auth/session-token` takes Anam's request body and `POST /compose/token` takes Simli's.

## Good to know

- **First session after a quiet spell:** a GPU starts, which takes about a minute and a half, and `STATUS` events say so. To avoid the wait, call `POST /v1/worker/warm` from your server when a user opens the page.
- **Picture and bandwidth:** the face is 512 × 512 at 25 fps, sent as JPEG frames over a WebSocket, about 1 MB/s. Use a decent connection.
- **Browsers:** current Chrome, Edge, Safari and Firefox. Uses `createImageBitmap`, `canvas.captureStream`, Web Audio and AudioWorklet (for the mic).
- **Content-Security-Policy:** allow `connect-src https://avatarapi.seshbird.com wss://avatarapi.seshbird.com`, and `script-src blob:` for the microphone (its AudioWorklet is loaded from a blob URL).

## Docs

- [Usage guide](https://avatarapi.seshbird.com/guide.html)
- [API reference](https://avatarapi.seshbird.com/docs)
- For coding agents: [llms.txt](https://avatarapi.seshbird.com/llms.txt) and [AGENTS.md](AGENTS.md)
- [examples/](examples/): a Node server and page, and a Python server

## Licence

MIT
