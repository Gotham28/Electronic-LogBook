export function ProgressArc({ value, label, ariaLabel }: {
  value: number;
  label: string;
  ariaLabel: string;
}) {
  const arcLength = 157;
  const progress = Math.max(0, Math.min(value, 100));

  return (
    <>
      <div className="relative h-[76px] w-[200px]">
        <svg viewBox="0 0 120 72" className="h-full w-full" role="img" aria-label={ariaLabel}>
          <path d="M 10 62 A 50 50 0 0 1 110 62" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="8" strokeLinecap="round" />
          <path d="M 10 62 A 50 50 0 0 1 110 62" fill="none" stroke="url(#home-progress-gradient)" strokeWidth="8" strokeLinecap="round" pathLength={arcLength} strokeDasharray={arcLength} strokeDashoffset={arcLength * (1 - progress / 100)} className="transition-[stroke-dashoffset] duration-[550ms] ease-out" />
          <defs><linearGradient id="home-progress-gradient"><stop stopColor="var(--gothos-mint)" /><stop offset="1" stopColor="var(--canopy-ochre)" /></linearGradient></defs>
          <text x="60" y="56" textAnchor="middle" className="fill-white text-[22px] font-semibold">{Math.round(value)}%</text>
        </svg>
      </div>
      <span className="-mt-1 text-sm text-white/75">{label}</span>
    </>
  );
}
