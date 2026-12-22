export interface SentFrame {
  seq: number;
  scene: { visible: boolean; caption?: string; lights?: unknown };
}

export function fakeRelay() {
  const relay = {
    requests: [] as string[],
    frames: [] as SentFrame[],
    publishers: [] as string[],
    viewers: 1,
    missing: [] as string[],
    uploadStatus: 200,
    down: false,
    released: () => relay.requests.filter((request) => request === "POST release").length,
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      const method = init?.method ?? "GET";
      const path = url.slice(url.indexOf("__stream/") + "__stream/".length);
      relay.requests.push(`${method} ${path}`);
      if (relay.down) throw new TypeError("the server is away");
      const sender = new Headers(init?.headers).get("x-artybox-publisher");
      if (sender) relay.publishers.push(sender);
      if (method === "PUT") {
        if (relay.uploadStatus === 200) relay.missing = relay.missing.filter((id) => `asset/${id}` !== path);
        return new Response("{}", { status: relay.uploadStatus });
      }
      if (path !== "frame") return Response.json({});
      const frame = JSON.parse(init!.body as string) as SentFrame;
      relay.frames.push(frame);
      return Response.json({ viewers: relay.viewers, missing: frame.scene.visible ? relay.missing : [] });
    },
  };
  return relay;
}
