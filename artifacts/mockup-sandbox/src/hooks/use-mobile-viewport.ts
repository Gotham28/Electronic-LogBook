import { useEffect } from "react";

// Account for the on-screen keyboard without persisting any form data.
export function useMobileViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const update = () => {
      const height = viewport?.height ?? window.innerHeight;
      const editing = document.activeElement?.matches(
        "input, textarea, select, [contenteditable='true']",
      );
      const keyboard =
        window.innerWidth < 768 && editing && window.innerHeight - height > 120;
      root.style.setProperty(
        "--mobile-viewport-height",
        `${Math.round(height)}px`,
      );
      root.style.setProperty(
        "--mobile-viewport-top",
        `${Math.round(viewport?.offsetTop ?? 0)}px`,
      );
      root.toggleAttribute("data-mobile-keyboard", Boolean(keyboard));
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--mobile-viewport-height");
      root.style.removeProperty("--mobile-viewport-top");
      root.removeAttribute("data-mobile-keyboard");
    };
  }, []);
}
