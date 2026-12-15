import * as React from "react";
import type { CSSProperties } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { pickNextStep } from "@/lib/next-step";
import { decideMochiCelebrate } from "@/lib/mochi-animation";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import { MochiAnimation } from "@/components/arogya/MochiAnimation";
import { useIsMobile } from "@/hooks/use-mobile";

type ProgressGap = { label: string; verified: number; target: number };
type GapsState = { gaps: ProgressGap[] } | { error: string } | null;

export function MochiCoachCard({ completion, gaps, onRetry }: { completion: number | null; gaps: GapsState; onRetry: () => void }) {
  const isMobile = useIsMobile();
  const error = gaps && "error" in gaps ? gaps.error : null;
  const successfulGaps = gaps && "gaps" in gaps ? gaps.gaps : null;
  const nextStep = successfulGaps ? pickNextStep(successfulGaps) : null;
  const [celebrateLabel, setCelebrateLabel] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!isMobile || !successfulGaps) return;
    const pointedKey = "mochi-coach-pointed";
    let pointedLabel: string | null = null;
    const celebrated = new Set<string>();
    try {
      pointedLabel = window.localStorage.getItem(pointedKey);
    } catch { /* Storage is optional. */ }
    if (pointedLabel) {
      try {
        if (window.localStorage.getItem(`mochi-celebrated:${pointedLabel}`) === "1") celebrated.add(pointedLabel);
      } catch { /* Storage is optional. */ }
    }
    const decision = decideMochiCelebrate(successfulGaps, pointedLabel, celebrated);
    if (decision.celebrateLabel) setCelebrateLabel(decision.celebrateLabel);
    try {
      if (decision.celebrateLabel) window.localStorage.setItem(`mochi-celebrated:${decision.celebrateLabel}`, "1");
      const currentLabel = decision.nextPointed;
      if (currentLabel) window.localStorage.setItem("mochi-coach-pointed", currentLabel);
      else window.localStorage.removeItem("mochi-coach-pointed");
    } catch { /* Storage is optional. */ }
  }, [successfulGaps, isMobile]);
  const pose = !gaps || nextStep ? "clipboard" : "celebrate";
  const base = import.meta.env.BASE_URL;
  return (
    <section className="fp-feature fp-home-coach md:hidden" aria-label="Mochi coaching">
      {error === null && (
          celebrateLabel || pose === "clipboard" ? (
          <MochiAnimation clip={celebrateLabel ? "celebrate" : "clipboard"} still={`${base}fresh/mochi-${celebrateLabel ? "celebrate" : "clipboard"}.png`} fallback={`${base}mochi/${celebrateLabel ? "celebrate" : "clipboard"}.png`} play={celebrateLabel ? `celebrate:${celebrateLabel}` : true} className="fp-home-coach-mochi" />
        ) : (
          <img
            key={pose}
            src={`${base}fresh/mochi-${pose}.png`}
            alt=""
            className="fp-home-coach-mochi"
            onError={(event) => {
              const image = event.currentTarget;
              if (image.src.endsWith(`/fresh/mochi-${pose}.png`)) image.src = `${base}mochi/${pose}.png`;
              else image.hidden = true;
            }}
          />
        )
      )}
      <div className={error === null ? "fp-home-coach-copy" : undefined}>
        <h2 className="fp-home-coach-title">From Mochi</h2>
        {error !== null ? (
          <MochiFetchError compact title="Unable to load shortfall breakdown" message={error} onRetry={onRetry} scope="dashboard-coach" />
        ) : (
          <p className="fp-home-coach-message" role={gaps ? undefined : "status"}>
            {gaps ? nextStep?.message ?? "Nothing due right now" : "Loading your targets…"}
          </p>
        )}
      </div>
      {completion !== null && (
        <div className="fp-home-completion">
          <p>Overall completion</p>
          <div
            className="fp-progress fp-home-progress"
            role="progressbar"
            aria-label="Overall completion"
            aria-valuenow={completion}
            style={{ "--fp-progress": `${completion}%` } as CSSProperties}
          >
            <span aria-hidden="true">{completion}%</span>
          </div>
        </div>
      )}
      {(nextStep || error !== null) && (
        <div className="fp-home-coach-actions">
          {nextStep && (
            <button type="button" className="fp-btn" onClick={() => window.dispatchEvent(new CustomEvent(MOBILE_ADD_LOG_EVENT, { detail: { action: nextStep.action } }))}>
              {nextStep.button}<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <Link href="/mochi" className="fp-home-link">Ask Mochi</Link>
        </div>
      )}
    </section>
  );
}
