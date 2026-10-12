// Lexical prompt input (Meta's editor framework, used by several chat UIs).
import { registerPlainText } from "@lexical/plain-text";
import { $createParagraphNode, $getRoot, createEditor } from "lexical";
import { mountSite } from "./common.js";

mountSite("lexical", (host) => {
  const el = document.createElement("div");
  el.contentEditable = "true";
  host.append(el);
  const editor = createEditor({
    namespace: "mock-ai",
    onError: (e) => {
      throw e;
    },
  });
  editor.setRootElement(el);
  registerPlainText(editor);
  return {
    element: el,
    getText: () => editor.getEditorState().read(() => $getRoot().getTextContent()),
    clear: () => {
      editor.update(
        () => {
          $getRoot().clear().append($createParagraphNode());
        },
        { discrete: true },
      );
    },
    focus: () => {
      editor.focus();
    },
    onChange: (cb) => {
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
        if (dirtyElements.size > 0 || dirtyLeaves.size > 0) cb();
      });
    },
  };
});
