interface RecognitionResultItem {
  transcript: string;
}

interface RecognitionResultList {
  length: number;
  [index: number]: { 0: RecognitionResultItem; isFinal: boolean };
}

interface RecognitionEvent {
  results: RecognitionResultList;
}

interface RecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onaudiostart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => RecognitionInstance;

export const VOICE_BRIDGE_NAME = "ArtyBoxVoice";
const BRIDGE_START = "start";
const BRIDGE_STOP = "stop";
const STOP_REPLY_TIMEOUT_MS = 3000;

interface VoiceBridge {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type VoiceReply =
  | { type: "partial" | "final"; text: string }
  | { type: "error"; error: string };

export function parseVoiceReply(data: unknown): VoiceReply | null {
  if (typeof data !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const reply = parsed as Record<string, unknown>;
  const isTextReply = (reply.type === "partial" || reply.type === "final") && typeof reply.text === "string";
  if (isTextReply) return { type: reply.type as "partial" | "final", text: reply.text as string };
  if (reply.type === "error" && typeof reply.error === "string") return { type: "error", error: reply.error };
  return null;
}

function voiceBridge(scope: Record<string, unknown>): VoiceBridge | null {
  const found = scope[VOICE_BRIDGE_NAME];
  if (typeof found !== "object" || found === null) return null;
  return typeof (found as Partial<VoiceBridge>).postMessage === "function" ? (found as VoiceBridge) : null;
}

class BridgeRecognition implements RecognitionInstance {
  lang = "";
  interimResults = true;
  continuous = true;
  onresult: ((event: RecognitionEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  private live = false;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly bridge: VoiceBridge) {}

  start(): void {
    this.clearStopTimer();
    this.live = true;
    this.bridge.onmessage = (event) => this.receive(event.data);
    this.bridge.postMessage(BRIDGE_START);
  }

  stop(): void {
    if (!this.live) return;
    this.bridge.postMessage(BRIDGE_STOP);
    this.clearStopTimer();
    this.stopTimer = setTimeout(() => this.finish(), STOP_REPLY_TIMEOUT_MS);
  }

  abort(): void {
    if (!this.live) return;
    this.bridge.postMessage(BRIDGE_STOP);
    this.finish();
  }

  private receive(data: unknown): void {
    const reply = parseVoiceReply(data);
    if (!this.live || !reply) return;
    if (reply.type === "error") {
      this.onerror?.({ error: reply.error });
      return this.finish();
    }
    const isFinal = reply.type === "final";
    this.onresult?.({ results: [{ 0: { transcript: reply.text }, isFinal }] });
    if (isFinal) this.finish();
  }

  private clearStopTimer(): void {
    if (this.stopTimer !== null) clearTimeout(this.stopTimer);
    this.stopTimer = null;
  }

  private finish(): void {
    this.clearStopTimer();
    this.live = false;
    this.bridge.onmessage = null;
    this.onend?.();
  }
}

function bridgeConstructor(bridge: VoiceBridge): RecognitionConstructor {
  return class extends BridgeRecognition {
    constructor() {
      super(bridge);
    }
  };
}

const BROWSER_REFUSALS = new Set(["not-allowed", "service-not-allowed"]);

function retire(instance: RecognitionInstance): void {
  instance.onresult = null;
  instance.onerror = null;
  instance.onend = null;
  instance.onaudiostart = null;
  instance.abort();
}

function browserThenBridge(Browser: RecognitionConstructor, bridge: VoiceBridge): RecognitionConstructor {
  const Bridge = bridgeConstructor(bridge);
  let browserRefused = false;
  return class implements RecognitionInstance {
    lang = "";
    interimResults = true;
    continuous = true;
    onresult: ((event: RecognitionEvent) => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    onaudiostart: (() => void) | null = null;
    private current: RecognitionInstance | null = null;
    private released = false;

    start(): void {
      this.released = false;
      if (browserRefused) return this.run(new Bridge(), false);
      this.run(new Browser(), true);
    }

    stop(): void {
      this.released = true;
      this.current?.stop();
    }

    abort(): void {
      this.released = true;
      this.current?.abort();
    }

    private run(instance: RecognitionInstance, mayFallBack: boolean): void {
      let heardSomething = false;
      this.current = instance;
      instance.lang = this.lang;
      instance.interimResults = this.interimResults;
      instance.continuous = this.continuous;
      instance.onresult = (event) => {
        heardSomething = true;
        this.onresult?.(event);
      };
      instance.onerror = (event) => {
        const refusedToStart = mayFallBack && !heardSomething && BROWSER_REFUSALS.has(event.error);
        if (!refusedToStart) return this.onerror?.(event);
        browserRefused = true;
        retire(instance);
        if (this.released) return this.end();
        this.run(new Bridge(), false);
      };
      instance.onend = () => this.end();
      instance.onaudiostart = () => this.onaudiostart?.();
      instance.start();
    }

    private end(): void {
      this.current = null;
      this.onend?.();
    }
  };
}

export function recognitionConstructor(scope: Record<string, unknown> = window as unknown as Record<string, unknown>): RecognitionConstructor | null {
  const found = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  const bridge = voiceBridge(scope);
  if (typeof found === "function") return bridge ? browserThenBridge(found as RecognitionConstructor, bridge) : (found as RecognitionConstructor);
  return bridge ? bridgeConstructor(bridge) : null;
}

export interface PushToTalkHandlers {
  onTranscript(text: string, final: boolean): void;
  onEnd(finalText: string): void;
  onError(message: string, code?: string): void;
  onWorking?(): void;
}

export class PushToTalk {
  private instance: RecognitionInstance | null = null;
  private heard = "";

  constructor(
    private readonly Recognition: RecognitionConstructor,
    private readonly handlers: PushToTalkHandlers,
    private readonly language: string = navigator.language || "en-GB",
  ) {}

  start(): void {
    if (this.instance) return;
    const instance = new this.Recognition();
    instance.lang = this.language;
    instance.interimResults = true;
    instance.continuous = true;
    this.heard = "";
    instance.onresult = (event) => {
      let text = "";
      let final = false;
      for (let index = 0; index < event.results.length; index += 1) {
        text += event.results[index][0].transcript;
        final = event.results[index].isFinal;
      }
      this.heard = text.trim();
      this.handlers.onTranscript(this.heard, final);
    };
    instance.onerror = (event) => {
      if (event.error !== "no-speech" && event.error !== "aborted") this.handlers.onError(`Speech input failed: ${event.error}`, event.error);
    };
    instance.onend = () => {
      this.instance = null;
      this.handlers.onEnd(this.heard);
    };
    instance.onaudiostart = () => this.handlers.onWorking?.();
    this.instance = instance;
    instance.start();
  }

  stop(): void {
    this.instance?.stop();
  }

  cancel(): void {
    const instance = this.instance;
    if (!instance) return;
    instance.onend = null;
    this.instance = null;
    instance.abort();
  }
}
