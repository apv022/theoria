import { useEffect } from "react";

/** Narrower than any phone's text, in pixels: such a formula always fits. */
const fits = 280;

const closing = /^[.,;:!?)\]’”%]+/;

/**
 * Two things a style sheet can't do for formulas in sentences: marking the ones with a part too wide for a phone that
 * can't be broken, and keeping the full stop or comma after a short one on the same line.
 */
export function useFormulas(lesson: string): void {
  useEffect(() => {
    const root = document.querySelector(".reader-lesson");
    if (!root) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Read everything first and write afterwards, so the page is laid out once.
        const wide: Element[] = [];
        const followed: [Element, Text, number][] = [];
        for (const formula of root.querySelectorAll<HTMLElement>(
          ":not(.katex-display, .with-mark) > .katex:not([data-wide], .mcf-figure *)",
        )) {
          const parts = [...formula.querySelectorAll<HTMLElement>(".base")];
          const next = formula.nextSibling;
          if (parts.some((part) => part.offsetWidth > fits)) wide.push(formula);
          else if (next instanceof Text) {
            const mark = closing.exec(next.data)?.[0];
            const all = parts.reduce((sum, part) => sum + part.offsetWidth, 0);
            if (mark && all < fits - 40)
              followed.push([formula, next, mark.length]);
          }
        }
        for (const formula of wide) formula.setAttribute("data-wide", "");
        for (const [formula, next, length] of followed) {
          const box = document.createElement("span");
          box.className = "with-mark";
          if (next.length > length) next.splitText(length);
          formula.before(box);
          box.append(formula, next);
        }
      });
    };
    look();
    // Explanations and hints come later.
    const seen = new MutationObserver(look);
    seen.observe(root, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [lesson]);
}
