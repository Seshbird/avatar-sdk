// Types for @seshbird/avatar-sdk.

/** Events a client emits. `AnamEvent` is the same object, for code written against Anam's SDK. */
export declare const AvatarEvent: {
  /** The face is connected and ready. Listener gets the session details. */
  readonly CONNECTION_ESTABLISHED: "CONNECTION_ESTABLISHED";
  /** The session ended (time limit, server, network, or stopStreaming). Listener gets a reason. */
  readonly CONNECTION_CLOSED: "CONNECTION_CLOSED";
  /** The <video> element started playing. */
  readonly VIDEO_PLAY_STARTED: "VIDEO_PLAY_STARTED";
  /** The conversation so far. Listener gets Message[]. */
  readonly MESSAGE_HISTORY_UPDATED: "MESSAGE_HISTORY_UPDATED";
  /** A line started playing. Listener gets the line id. */
  readonly TALK_STARTED: "TALK_STARTED";
  /** A line finished playing (or was interrupted). Listener gets the line id. */
  readonly TALK_ENDED: "TALK_ENDED";
  /** Progress while connecting, e.g. while a GPU starts. Listener gets a message. */
  readonly STATUS: "STATUS";
  /** Something went wrong; the session may continue. Listener gets a message. */
  readonly ERROR: "ERROR";
};
export declare const AnamEvent: typeof AvatarEvent;
export type AvatarEventName = (typeof AvatarEvent)[keyof typeof AvatarEvent];

export interface Message {
  role: "user" | "persona";
  content: string;
}

export interface SessionReady {
  fps: number;
  sample_rate: number;
  width: number;
  height: number;
  mode: "talk" | "passthrough" | "managed";
  name: string;
  session_limit_seconds: number;
}

export interface ClientOptions {
  /** Don't use the microphone, even in a managed (conversation) session. */
  disableInputAudio?: boolean;
  /** Override the server address that is inside the session token. */
  baseUrl?: string;
}

export interface AgentAudioStream {
  /** Send PCM audio for the face to say (mono, 16-bit little-endian, at the stream's rate). */
  sendAudioChunk(chunk: Uint8Array | ArrayBuffer | Int16Array): void;
  /** The current line is complete. */
  endSequence(): void;
}

export declare class AvatarClient {
  constructor(sessionToken: string, options?: ClientOptions);
  addListener(event: "CONNECTION_ESTABLISHED", fn: (ready: SessionReady) => void): void;
  addListener(event: "MESSAGE_HISTORY_UPDATED", fn: (messages: Message[]) => void): void;
  addListener(event: "TALK_STARTED" | "TALK_ENDED", fn: (lineId: string) => void): void;
  addListener(event: "CONNECTION_CLOSED" | "STATUS" | "ERROR", fn: (message: string) => void): void;
  addListener(event: AvatarEventName, fn: (...args: any[]) => void): void;
  removeListener(event: AvatarEventName, fn: (...args: any[]) => void): void;
  /** Connects and plays the face and its voice in a <video> (element or element id). */
  streamToVideoElement(target: string | HTMLVideoElement): Promise<HTMLVideoElement>;
  /** Say text in the session's voice (talk and managed sessions). */
  talk(text: string): Promise<void>;
  /** Stop the current line and drop anything queued. */
  interruptPersona(): void;
  /** Stream your own audio for the face to say (passthrough sessions). */
  createAgentAudioInputStream(opts?: { encoding?: "pcm_s16le"; sampleRate?: number; channels?: 1 }): AgentAudioStream;
  /** Stop or resume sending the microphone (managed sessions). */
  muteInputAudio(): void;
  unmuteInputAudio(): void;
  /** End the session. Safe to call twice. */
  stopStreaming(): Promise<void>;
}

export declare function createClient(sessionToken: string, options?: ClientOptions): AvatarClient;

/** The public part of a session token: where it connects and when it expires. */
export declare function tokenInfo(token: string): { sessionId: string; url: string; expiresAt: Date };

/** Parses one binary video chunk (exposed for testing and custom players). */
export declare function parseChunk(buf: ArrayBuffer): {
  header: { seq: number; speech: boolean; fps: number; sample_rate: number; events: { type: "line_start" | "line_end"; id: string; at: number }[]; frame_sizes: number[]; pcm_bytes: number };
  frames: Uint8Array[];
  pcm: Int16Array;
};
