import * as React from "react";
import {
  initialMochiAnimationState,
  transitionMochiAnimation,
  type MochiAnimationState,
} from "@/lib/mochi-animation";

export type MochiClip = "clipboard" | "wave" | "thinking" | "celebrate" | "flyup";

type MochiAnimationProps = {
  clip: MochiClip;
  still: string;
  fallback?: string;
  play: boolean | string | number;
  loop?: boolean;
  className?: string;
  alt?: string;
};

export function MochiAnimation({ clip, still, fallback, play, loop = false, className, alt = "" }: MochiAnimationProps) {
  const [state, setState] = React.useState<MochiAnimationState>(initialMochiAnimationState);
  const [eligible, setEligible] = React.useState(false);
  const [imageKey, setImageKey] = React.useState(0);
  const [stillSrc, setStillSrc] = React.useState(still);
  const [stillFailed, setStillFailed] = React.useState(false);
  const base = import.meta.env.BASE_URL;

  React.useEffect(() => {
    setStillSrc(still);
    setStillFailed(false);
  }, [still, fallback]);

  React.useEffect(() => {
    const viewport = window.matchMedia("(max-width: 767px)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setEligible(viewport.matches && !motion.matches);
    update();
    viewport.addEventListener("change", update);
    motion.addEventListener("change", update);
    return () => {
      viewport.removeEventListener("change", update);
      motion.removeEventListener("change", update);
    };
  }, []);

  React.useEffect(() => {
    if (!eligible || play === false) {
      setState((current) => transitionMochiAnimation(current, { type: "play", playKey: false, enabled: false }));
      return;
    }
    setState((current) => transitionMochiAnimation(current, { type: "play", playKey: play, enabled: eligible }, loop));
    setImageKey((key) => key + 1);
  }, [eligible, loop, play]);

  React.useEffect(() => {
    if (state.phase !== "playing") return undefined;
    const timer = window.setTimeout(() => {
      if (loop) setImageKey((key) => key + 1);
      else setState((current) => transitionMochiAnimation(current, { type: "ended" }, loop));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [loop, state.phase, imageKey]);

  return (
    <span className={`mochi-animation ${className ?? ""}`}>
      {!stillFailed && <img
        className="mochi-animation-still"
        src={stillSrc}
        alt={alt}
        onError={() => {
          if (fallback && stillSrc !== fallback) setStillSrc(fallback);
          else setStillFailed(true);
        }}
        style={{ visibility: state.phase === "playing" ? "hidden" : "visible" }}
      />}
      {(state.phase === "loading" || state.phase === "playing") && (
        <img
          key={imageKey}
          src={`${base}fresh/anim/mochi-${clip}.webp`}
          alt={alt}
          className="mochi-animation-clip"
          onLoad={() => setState((current) => transitionMochiAnimation(current, { type: "loaded" }, loop))}
          onError={() => setState((current) => transitionMochiAnimation(current, { type: "disabled" }, loop))}
          style={{ opacity: state.phase === "playing" ? 1 : 0 }}
        />
      )}
    </span>
  );
}
