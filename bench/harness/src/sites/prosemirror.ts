// ProseMirror prompt input (the editor family used by e.g. claude.ai and chatgpt.com).
import { schema } from "prosemirror-schema-basic";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { mountSite } from "./common.js";

mountSite("prosemirror", (host) => {
  const listeners: (() => void)[] = [];
  const fresh = (): EditorState => EditorState.create({ schema });
  const view: EditorView = new EditorView(host, {
    state: fresh(),
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      if (tr.docChanged) for (const cb of listeners) cb();
    },
  });
  return {
    element: view.dom,
    getText: () => view.state.doc.textBetween(0, view.state.doc.content.size, "\n"),
    clear: () => {
      view.updateState(fresh());
    },
    focus: () => {
      view.focus();
    },
    onChange: (cb) => {
      listeners.push(cb);
    },
  };
});
