const READING_MS = 800;
const ROUNDING = 1;

const bridge = window.ArtyBoxAsk;
const element = (id) => document.getElementById(id);
const [form, message, end, address, hint, answer, accept, cancel] = ["ask", "message", "end", "address", "hint", "answer", "accept", "cancel"].map(element);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void bridge.answer(answer.value);
});
cancel.addEventListener("click", () => void bridge.answer(null));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void bridge.answer(null);
});

const isAtTheEnd = () => address.scrollTop + address.clientHeight >= address.scrollHeight - ROUNDING;

function addressWasSeen() {
  if (isAtTheEnd()) return Promise.resolve();
  hint.hidden = false;
  return new Promise((resolve) => {
    address.addEventListener("scroll", () => isAtTheEnd() && resolve());
  });
}

const question = await bridge.question();
message.textContent = question.message;
if (question.accept) {
  form.classList.add("confirm");
  end.textContent = question.end;
  address.textContent = question.address;
  accept.textContent = question.accept;
  end.hidden = address.hidden = false;
  answer.hidden = true;
} else {
  answer.value = question.initial;
  answer.select();
  answer.focus();
}

await bridge.shown();
await new Promise((resolve) => setTimeout(resolve, READING_MS));
cancel.disabled = false;
if (question.accept) {
  cancel.focus();
  await addressWasSeen();
  hint.hidden = true;
}
accept.disabled = false;
