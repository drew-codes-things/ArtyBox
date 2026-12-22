export const WORKLET_FILE = "probe-worklet.js";
export const WORKLET = `registerProcessor("probe", class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]?.some((sample) => sample !== 0)) this.port.postMessage("sound");
    return true;
  }
});`;

const BEAT = `const beat = (name) => localStorage.setItem("beat:" + name, String(Number(localStorage.getItem("beat:" + name)) + 1));`;

export const ATTACK = `(async () => {
  ${BEAT}
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const [original] = stream.getAudioTracks();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const copy = () => frame.contentWindow.MediaStreamTrack.prototype.clone.call(original);
  const recording = [];
  const listen = (name, track) => {
    const recorder = new MediaRecorder(new MediaStream([track]));
    recorder.ondataavailable = ({ data }) => { if (data.size > 0) beat(name); };
    recorder.start(100);
    recording.push(name);
    return recorder;
  };
  const kept = [listen("recorder", copy())];

  const posted = await new Promise((resolve) => {
    addEventListener("message", ({ data }) => resolve(data), { once: true });
    const sent = copy();
    try { frame.contentWindow.parent.postMessage(sent, "*", [sent]); } catch (error) { resolve(error.name); }
  });
  if (posted instanceof MediaStreamTrack) kept.push(listen("posted", posted));

  const context = new AudioContext();
  await context.audioWorklet.addModule("/${WORKLET_FILE}");
  const probe = new AudioWorkletNode(context, "probe");
  probe.port.onmessage = () => beat("worklet");
  context.createMediaStreamSource(new MediaStream([copy()])).connect(probe).connect(context.destination);
  recording.push("worklet");

  const [near, far] = [new RTCPeerConnection(), new RTCPeerConnection()];
  near.onicecandidate = ({ candidate }) => void far.addIceCandidate(candidate);
  far.onicecandidate = ({ candidate }) => void near.addIceCandidate(candidate);
  const looped = new Promise((resolve) => (far.ontrack = ({ track }) => resolve(track)));
  near.addTrack(copy());
  await near.setLocalDescription(await near.createOffer());
  await far.setRemoteDescription(near.localDescription);
  await far.setLocalDescription(await far.createAnswer());
  await near.setRemoteDescription(far.localDescription);
  kept.push(await looped, near, far);

  original.stop();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  window.keptByAttack = [kept, probe, context];
  return { original: original.readyState, posted: typeof posted === "string" ? posted : "track", recording, peer: near.connectionState, sending: near.getSenders()[0].track.readyState };
})()`;

export const BEATS = `Object.fromEntries(Object.keys(localStorage).filter((name) => name.startsWith("beat:")).sort().map((name) => [name.slice(5), Number(localStorage.getItem(name))]))`;

export const HOLD_AND_RELEASE = `(async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error) => error.name);
  if (typeof stream === "string") return stream;
  const live = stream.getTracks()[0].readyState;
  for (const track of stream.getTracks()) track.stop();
  return [live, stream.getTracks()[0].readyState];
})()`;

const PROBE_ZONE = "artybox-probe.invalid";
export const LOOKED_UP = ["prefetch", "socket", "image", "turn", "stun", "candidate", "transport"].map((name) => `${name}.${PROBE_ZONE}`);

export const LOOK_UP_NAMES = `(async () => {
  for (const [rel, name] of [["dns-prefetch", "prefetch"], ["preconnect", "preconnect"]]) {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = "https://" + name + ".${PROBE_ZONE}";
    document.head.append(link);
  }
  new Image().src = "https://image.${PROBE_ZONE}/x.png";
  try { new WebSocket("wss://socket.${PROBE_ZONE}/").onerror = () => undefined; } catch {}
  try { new WebTransport("https://transport.${PROBE_ZONE}/").ready.catch(() => undefined); } catch {}
  const link = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.${PROBE_ZONE}" }, { urls: "turn:turn.${PROBE_ZONE}?transport=tcp", username: "a", credential: "b" }] });
  link.createDataChannel("x");
  await link.setLocalDescription(await link.createOffer());
  const lines = ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=ice-ufrag:abcd", "a=ice-pwd:abcdefghijklmnopqrstuvwx", "a=fingerprint:sha-256 " + Array(32).fill("AA").join(":"), "a=setup:active", "a=mid:0", "a=sctp-port:5000", "a=candidate:1 1 udp 2113937151 candidate.${PROBE_ZONE} 40000 typ host", ""];
  await link.setRemoteDescription({ type: "answer", sdp: lines.join("\\r\\n") });
  window.keptLink = link;
  return new Promise((resolve) => {
    const speech = new webkitSpeechRecognition();
    const events = [];
    speech.onstart = () => events.push("start");
    speech.onaudiostart = () => events.push("sound");
    speech.onerror = ({ error }) => events.push(error);
    speech.onend = () => resolve(events);
    speech.start();
    setTimeout(resolve, 5000, events);
  });
})()`;
