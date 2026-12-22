import { get, text } from "./elements.js";
get("setup").addEventListener("click", () =>
  get<HTMLDialogElement>("guide").showModal(),
);
const pip = get("pip");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let greeting = 0;
let timer = 0;
pip.addEventListener("click", () => {
  const lines = [
    "Hi! I’m Pip.",
    "I keep an eye on the queue.",
    "Drafts only. You decide what ships.",
  ];

  text("pip-line", lines[greeting++ % lines.length]!);
  pip.classList.add("greet");
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    pip.classList.remove("greet");
    text("pip-line", "");
  }, 2300);
});
document.addEventListener(
  "pointermove",
  (event) => {
    if (reduce.matches || event.pointerType === "touch") return;
    const b = pip.getBoundingClientRect();
    if (b.bottom < 0) return;
    const dx = event.clientX - b.left - b.width / 2,
      dy = event.clientY - b.top - b.height * 0.46;
    const scale = 8 / Math.max(90, Math.hypot(dx, dy));
    pip.style.setProperty("--look-x", dx * scale + "px");
    pip.style.setProperty("--look-y", dy * scale + "px");
  },
  { passive: true },
);
