const bridge = window.ArtyBoxAsk;
const answer = document.getElementById("answer");

document.getElementById("ask").addEventListener("submit", (event) => {
  event.preventDefault();
  void bridge.answer(answer.value);
});
document.getElementById("cancel").addEventListener("click", () => void bridge.answer(null));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void bridge.answer(null);
});

const question = await bridge.question();
document.getElementById("message").textContent = question.message;
answer.value = question.initial;
if (question.accept) {
  answer.hidden = true;
  document.getElementById("accept").textContent = question.accept;
  document.getElementById("cancel").focus();
} else {
  answer.select();
  answer.focus();
}
