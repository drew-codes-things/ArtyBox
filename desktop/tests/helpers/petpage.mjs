const APP_FRAME = { url: "artybox://app/", parent: null };

export const HELLO = Object.freeze([{ role: "user", content: "hello" }]);
export const madeUpChat = (changes = {}) => ({ messages: HELLO, listens: true, isMuted: false, model: "arty", key: null, draft: "", isDraftCut: false, ...changes });

export function livePage(contents, { chat = madeUpChat(), answers = {}, stored = {} } = {}) {
  const page = { chat, stored, commands: [], looks: [], settings: [], loads: 1, answers };
  const call = (name, ...given) => contents.handlers[name]({ senderFrame: contents.mainFrame }, ...given);
  const kept = { send: contents.send.bind(contents), crash: contents.forcefullyCrashRenderer.bind(contents), reload: contents.reload.bind(contents) };

  function handle(command) {
    page.commands.push(command);
    if (command.kind === "carry-on") return;
    const given = page.answers[command.kind]?.(command);
    if (given === "nothing") return;
    if (command.kind === "give" && given === undefined) page.chat = command.chat;
    void call("pet:answer", command.id, given ?? (command.kind === "take" ? { chat: page.chat } : {}));
  }

  contents.send = (channel, value) => {
    kept.send(channel, value);
    if (channel === "pet:look") page.looks.push(value);
    if (channel === "pet:settings") page.settings.push(value);
    if (channel === "pet:look-up-stored" && page.stored !== null) queueMicrotask(() => void call("pet:stored", page.stored));
    if (channel === "pet:chat") queueMicrotask(() => handle(value));
  };
  contents.forcefullyCrashRenderer = () => {
    kept.crash();
    setImmediate(() => contents.emit("render-process-gone"));
  };
  contents.reload = () => {
    kept.reload();
    page.loads += 1;
    setImmediate(() => {
      contents.emit("did-navigate");
      void call("pet:ready");
    });
  };
  contents.mainFrame.url ||= APP_FRAME.url;
  return Object.assign(page, { call, kinds: () => page.commands.map(({ kind }) => kind) });
}
