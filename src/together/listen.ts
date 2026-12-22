import { rootMeanSquare } from "../volume";
import type { Listener } from "./watch";

const ANALYSER_SIZE = 1024;
const SILENT: Listener = { energy: () => null, close: () => undefined };

type Capturing = HTMLMediaElement & { captureStream?: () => MediaStream };

export function listenToPlayer(player: HTMLMediaElement): Listener {
  const capturing = player as Capturing;
  if (!capturing.captureStream) return SILENT;
  let context: AudioContext | null = null;
  try {
    const stream = capturing.captureStream();
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_SIZE;
    context.createMediaStreamSource(stream).connect(analyser);
    void context.resume();
    const samples = new Float32Array(ANALYSER_SIZE);
    const opened = context;
    return {
      energy: () => {
        if (opened.state !== "running") return null;
        analyser.getFloatTimeDomainData(samples);
        return rootMeanSquare(samples);
      },
      close: () => {
        for (const track of stream.getTracks()) track.stop();
        void opened.close();
      },
    };
  } catch {
    void context?.close();
    return SILENT;
  }
}
