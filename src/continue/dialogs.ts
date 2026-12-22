import { messageCount, olderCount, type Choice, type Question } from "./flow";

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const created = Object.assign(document.createElement(tag), props);
  created.append(...children);
  return created;
}

export function button(label: string, onClick: () => void): HTMLButtonElement {
  const created = node("button", { type: "button", textContent: label });
  created.addEventListener("click", onClick);
  return created;
}

function openModal(heading: string, content: HTMLElement[], onClose: () => void): HTMLDialogElement {
  const title = node("h2", { id: "continue-dialog-title", textContent: heading });
  const dialog = node("dialog", { className: "continue-dialog", tabIndex: -1 }, [title, ...content]);
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") event.stopPropagation();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    onClose();
  });
  document.body.append(dialog);
  dialog.showModal();
  dialog.focus();
  return dialog;
}

function questionLines(question: Question): HTMLElement[] {
  const lines = [node("p", {}, [node("strong", { textContent: question.origin }), " offers a conversation."])];
  if (question.title) lines.push(node("p", { textContent: `Title: ${question.title}` }));
  lines.push(node("p", { textContent: `${messageCount(question.count)}.` }));
  if (question.omitted > 0) lines.push(node("p", { textContent: `${olderCount(question.omitted)} will be left out.` }));
  if (question.replaces) lines.push(node("p", { textContent: "It replaces the conversation that is open here." }));
  return lines;
}

export function askToContinue(question: Question): Promise<Choice> {
  return new Promise((resolve) => {
    let choice: Choice = "no";
    const choose = (next: Choice) => (): void => {
      choice = next;
      dialog.close();
    };
    const details = node("div", { id: "continue-dialog-details" }, questionLines(question));
    const actions = node("div", { className: "continue-actions" }, [button("Continue", choose("once"))]);
    if (question.canTrust) actions.append(button("Always from this address", choose("always")));
    actions.append(button("Not now", choose("no")));
    const dialog = openModal("Continue a conversation?", [details, actions], () => resolve(choice));
    dialog.setAttribute("aria-describedby", details.id);
  });
}

export function showAllowedSites(origins: () => string[], remove: (origin: string) => void, onClose: () => void): void {
  const list = node("ul", { className: "continue-sites" });
  const done = button("Close", () => dialog.close());
  const fill = (): void => {
    list.replaceChildren(
      ...origins().map((origin) => {
        const takeBack = button("Remove", () => {
          remove(origin);
          fill();
          (list.querySelector("button") ?? done).focus();
        });
        takeBack.setAttribute("aria-label", `Remove ${origin}`);
        return node("li", {}, [node("span", { textContent: origin }), takeBack]);
      }),
    );
  };
  const note = node("p", { textContent: "These addresses can continue a conversation here without asking." });
  const dialog = openModal("Allowed sites", [note, list, node("div", { className: "continue-actions" }, [done])], onClose);
  fill();
}
