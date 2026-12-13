import * as React from "react";
import {
  initialMochiAnimationState,
  sameMochiPlaybackInputs,
  transitionMochiAnimation,
  type MochiPlaybackInputs,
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

let nextRequestId = 0;
const createRequestId = () => `mochi-${++nextRequestId}`;

type PlaybackSnapshot = { inputs: MochiPlaybackInputs | null; state: MochiAnimationState };

export function MochiAnimation({ clip, still, fallback, play, loop = false, className, alt = "" }: MochiAnimationProps) {
  const [playback, setPlayback] = React.useState<PlaybackSnapshot>({ inputs: null, state: initialMochiAnimationState });
  const [eligible, setEligible] = React.useState(false);
  const [stillSrc, setStillSrc] = React.useState(still);
  const [stillFailed, setStillFailed] = React.useState(false);
  const base = import.meta.env.BASE_URL;

  React.useEffect(() => {
    const inputs = { clip, play, loop, eligible };
    const requestId = createRequestId();
    setPlayback((current) => {
      if (sameMochiPlaybackInputs(current.inputs, inputs)) return current;
      const state = eligible && play !== false
        ? transitionMochiAnimation(current.state, { type: "play", attempt: { clip, requestId, phase: "loading", loop } })
        : transitionMochiAnimation(current.state, { type: "reset" });
      return { inputs, state };
    });
  }, [clip, play, loop, eligible]);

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

  const inputs = { clip, play, loop, eligible };
  const currentState = sameMochiPlaybackInputs(playback.inputs, inputs) ? playback.state : initialMochiAnimationState;
  const attempt = currentState.attempt;
  const activeAttempt = attempt?.phase === "loading" || attempt?.phase === "playing" ? attempt : null;
  const phase = activeAttempt?.phase ?? "still";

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
        style={{ visibility: phase === "playing" ? "hidden" : "visible" }}
      />}
      {activeAttempt && (
        <img
          key={activeAttempt.requestId}
          src={`${base}fresh/anim/mochi-${activeAttempt.clip}.webp?request=${encodeURIComponent(activeAttempt.requestId)}`}
          alt={alt}
          className="mochi-animation-clip"
          onLoad={() => setPlayback((current) => ({ ...current, state: transitionMochiAnimation(current.state, { type: "loaded", requestId: activeAttempt.requestId }) }))}
          onError={() => setPlayback((current) => ({ ...current, state: transitionMochiAnimation(current.state, { type: "failed", requestId: activeAttempt.requestId }) }))}
          style={{ opacity: phase === "playing" ? 1 : 0 }}
        />
      )}
    </span>
  );
}
