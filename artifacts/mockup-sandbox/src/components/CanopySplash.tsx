import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useIsMobile } from "@/hooks/use-mobile";
import { isDemoMovieActive } from "@/lib/demoSession";
import { BotanicalBackground } from "@/components/BotanicalBackground";
import { canopySplashPlan, claimCanopySplash } from "@/lib/canopy-splash";

let splashAttempted = false;

export function CanopySplash() {
  const isMobile = useIsMobile();
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = React.useState(false);
  const skipRef = React.useRef<HTMLButtonElement>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const plan = canopySplashPlan(reducedMotion === true);

  React.useEffect(() => {
    if (!isMobile || reducedMotion === null || splashAttempted) return;
    splashAttempted = true;
    if (isDemoMovieActive()) return;
    const claimed = claimCanopySplash(() => window.localStorage);
    if (claimed) setVisible(true);
  }, [isMobile, reducedMotion]);

  React.useEffect(() => {
    if (!visible) return;
    skipRef.current?.focus();
    const exitDurationMs = plan.variant === "fade" ? 200 : 300;
    timerRef.current = setTimeout(() => setVisible(false), plan.durationMs - exitDurationMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [visible, plan.durationMs]);

  const dismiss = React.useCallback((event?: React.SyntheticEvent) => {
    event?.preventDefault();
    event?.stopPropagation();
    setVisible(false);
  }, []);

  React.useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        event.preventDefault();
        skipRef.current?.focus();
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setVisible(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible]);

  return typeof document === "undefined" ? null : createPortal(
    <AnimatePresence>
      {visible && isMobile && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Welcome"
          className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-[var(--gothos-bg)] text-center"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: plan.variant === "fade" ? 0.2 : 0.3 } }}
          transition={{ duration: plan.variant === "fade" ? 0.2 : 0.3 }}
          onClick={dismiss}
          onKeyDown={(event) => event.key === "Escape" && dismiss(event)}
        >
          <button
            ref={skipRef}
            type="button"
            className="absolute right-4 top-4 z-[4] min-h-11 min-w-11 rounded-full border border-forest/20 bg-white/80 px-4 text-sm font-semibold text-forest shadow-sm"
            onClick={dismiss}
          >Skip</button>
          {plan.variant === "full" && (
            <motion.div
              className="absolute inset-0"
              aria-hidden="true"
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            >
              <BotanicalBackground />
            </motion.div>
          )}
          <div className="relative z-[2] flex flex-col items-center">
            {plan.variant === "full" && (
              <motion.img
                src={`${import.meta.env.BASE_URL}hoot-body.png`}
                alt=""
                className="mb-2 h-28 w-28 object-contain"
                initial={{ opacity: 0, x: "55vw", y: -28 }}
                animate={{ opacity: 1, x: 0, y: [0, -4, 0] }}
                transition={{
                  opacity: { delay: 0.4, duration: 0.01 },
                  x: { delay: 0.4, duration: 0.5, ease: [0.22, 1, 0.36, 1] },
                  y: { delay: 0.9, duration: 0.5, ease: "easeInOut" },
                }}
              />
            )}
            <motion.img
              src="/gothos-owl-emblem.png"
              alt=""
              className={plan.variant === "fade" ? "h-28 w-28 object-contain" : "h-16 w-16 object-contain"}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: plan.variant === "full" ? 0.9 : 0.08, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            />
            <motion.p className="mt-3 font-serif text-2xl font-semibold tracking-tight text-forest" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: plan.variant === "full" ? 1 : 0.12, duration: 0.35 }}>Gothos Lab</motion.p>
            <motion.p className="mt-1 text-sm font-medium tracking-[0.18em] text-moss" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: plan.variant === "full" ? 1.08 : 0.16, duration: 0.35 }}>E-Logbook</motion.p>
          </div>
          {plan.variant === "full" && (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-[45%] rounded-b-[50%_8%] bg-forest"
              initial={{ y: "-105%" }}
              animate={{ y: ["-105%", "-105%", "0%"] }}
              transition={{ delay: 1.4, duration: 0.5, times: [0, 0.25, 1], ease: [0.22, 1, 0.36, 1] }}
            />
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
