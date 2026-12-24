export function button(text: string, onClick: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", onClick);
  return made;
}

export function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "stream-field";
  label.append(text, control);
  return label;
}

export function statusLine(): HTMLParagraphElement {
  const status = document.createElement("p");
  status.className = "addons-status";
  status.setAttribute("role", "status");
  return status;
}
