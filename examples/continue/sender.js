"use strict";

const VERSION = 1;
const WAIT_FOR_READY_MS = 5 * 60 * 1000;

const conversation = {
  title: "A day at the sea",
  messages: [
    { role: "user", content: "Can you help me plan a day at the sea?" },
    { role: "assistant", content: "Sure. Pack water, sunscreen and a windbreaker." },
  ],
};

let stopListening = () => {};

function report(text) {
  document.getElementById("result").textContent = text;
}

function continueInArtyBox() {
  stopListening();
  const box = new URL(document.getElementById("address").value);
  box.hash = "continue";
  const tab = window.open(box.href, "_blank");
  if (!tab) {
    report("The browser blocked the new tab.");
    return;
  }
  let sent = false;
  const receive = (event) => {
    if (event.source !== tab || event.origin !== box.origin) return;
    const type = event.data && event.data.type;
    if (type === "artybox.continue.ready" && !sent) {
      sent = true;
      tab.postMessage({ type: "artybox.continue.offer", version: VERSION, ...conversation }, box.origin);
      report("Offered. Answer in the ArtyBox tab.");
    } else if (type === "artybox.continue.taken" || type === "artybox.continue.refused") {
      report(type.endsWith("taken") ? "ArtyBox took the conversation." : "ArtyBox did not take the conversation.");
      stopListening();
    }
  };
  const timer = window.setTimeout(() => {
    if (!sent) report("ArtyBox never said it was ready.");
    if (!sent) stopListening();
  }, WAIT_FOR_READY_MS);
  stopListening = () => {
    window.clearTimeout(timer);
    window.removeEventListener("message", receive);
  };
  window.addEventListener("message", receive);
  report("Waiting for ArtyBox.");
}

document.getElementById("continue").addEventListener("click", continueInArtyBox);
