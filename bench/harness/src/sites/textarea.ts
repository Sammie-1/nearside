// Plain <textarea> prompt input (generic fallback; FR-INT-10 "protect this site").
import { mountSite } from "./common.js";

mountSite("textarea", (host) => {
  const ta = document.createElement("textarea");
  ta.rows = 8;
  host.append(ta);
  return {
    element: ta,
    getText: () => ta.value,
    clear: () => {
      ta.value = "";
    },
    focus: () => {
      ta.focus();
    },
    onChange: (cb) => {
      ta.addEventListener("input", cb);
    },
  };
});
