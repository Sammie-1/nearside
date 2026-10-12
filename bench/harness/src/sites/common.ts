// Shared chat shell for the mock AI sites. Each site supplies an editor; this wires the send
// button to /api/chat (the site's own network traffic) and renders the reply.

export interface EditorHandle {
  /** The element a user types into (the adapter's input selector). */
  readonly element: HTMLElement;
  getText(): string;
  clear(): void;
  focus(): void;
  /** Calls `cb` after every content change committed by the editor. */
  onChange(cb: () => void): void;
}

export interface SiteApi extends EditorHandle {
  readonly name: string;
}

declare global {
  interface Window {
    __site?: SiteApi;
  }
}

export function mountSite(name: string, make: (host: HTMLElement) => EditorHandle): void {
  const host = document.getElementById("editor-host");
  const form = document.getElementById("composer");
  const messages = document.getElementById("messages");
  if (!host || !form || !messages) throw new Error("mock site: missing layout");

  const editor = make(host);
  editor.element.classList.add("editor");
  editor.element.dataset.nearsideInput = "true";
  editor.element.setAttribute("aria-label", "Message");

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const prompt = editor.getText();
    const user = document.createElement("div");
    user.dataset.testid = "user-message";
    user.textContent = prompt;
    messages.append(user);
    editor.clear();
    void fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt }),
    })
      .then((r) => r.json() as Promise<{ reply: string }>)
      .then(({ reply }) => {
        const bot = document.createElement("div");
        bot.dataset.testid = "assistant-message";
        bot.textContent = reply;
        messages.append(bot);
      });
  });

  window.__site = { name, ...editor };
}
