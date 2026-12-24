export interface SlowBody {
  response(signal: AbortSignal): Response;
  sent(): number;
}

export function endlessBody(pieceBytes: number, everyMs = 0): SlowBody {
  let sent = 0;
  const response = (signal: AbortSignal): Response => {
    const body = new ReadableStream<Uint8Array>(
      {
        start: (controller) => signal.addEventListener("abort", () => controller.error(signal.reason)),
        pull: async (controller) => {
          if (everyMs > 0) await new Promise((resolve) => setTimeout(resolve, everyMs));
          if (signal.aborted) return;
          sent += pieceBytes;
          controller.enqueue(new Uint8Array(pieceBytes));
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(body);
  };
  return { response, sent: () => sent };
}
