import * as React from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";
import { BotanicalBackground } from "@/components/BotanicalBackground";
import { useIsMobile } from "@/hooks/use-mobile";
import { shouldCollapseHeader } from "@/lib/header-collapse";

type CanopyContextValue = {
  slot: HTMLElement | null;
  setSlot: React.Dispatch<React.SetStateAction<HTMLDivElement | null>>;
  titleOwner: string | null;
  setTitleOwner: React.Dispatch<React.SetStateAction<string | null>>;
};

const CanopyContext = React.createContext<CanopyContextValue | null>(null);

export function CanopyProvider({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = React.useState<HTMLDivElement | null>(null);
  const [titleOwner, setTitleOwner] = React.useState<string | null>(null);
  const value = React.useMemo(() => ({ slot, setSlot, titleOwner, setTitleOwner }), [slot, titleOwner]);
  return <CanopyContext.Provider value={value}>{children}</CanopyContext.Provider>;
}

export function CanopyHeader({ title, subtitle, leading, actions }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  leading?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const context = React.useContext(CanopyContext);
  const leavesRef = React.useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const ownsTitle = Boolean(context?.titleOwner);

  const [collapsed, setCollapsed] = React.useState(false);
  React.useEffect(() => {
    if (!leavesRef.current) return;
    const scrollContainer = leavesRef.current.closest<HTMLElement>('[data-slot="sidebar-inset"]');
    if (!scrollContainer) return;
    const updateHeader = () => setCollapsed((current) => shouldCollapseHeader(scrollContainer.scrollTop, current));
    scrollContainer.addEventListener("scroll", updateHeader, { passive: true });
    updateHeader();
    return () => scrollContainer.removeEventListener("scroll", updateHeader);
  }, []);

  return (
    <>
      <header data-header-collapsed={collapsed} className="print-hidden sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line-soft bg-white/90 px-3 backdrop-blur-xl md:h-[72px] md:px-6 canopy-bar">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          {leading}
          <div className="hidden h-7 w-px bg-sage max-md:hidden sm:block" />
          <div className={`canopy-collapsible-title min-w-0 ${ownsTitle ? "mobile-shell-title-owned" : ""}`}>
            {title}
            <div className="contents max-md:hidden">{subtitle}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </header>
      <div className="canopy-body print-hidden md:hidden">
        <div ref={leavesRef} aria-hidden="true" data-header-collapsed={collapsed} className="canopy-leaves">
          <BotanicalBackground variant="canopy" />
        </div>
        <div ref={context?.setSlot} className="relative z-[1]" />
      </div>
    </>
  );
}

export function CanopyExtension({ children, ownsTitle = false }: { children: React.ReactNode; ownsTitle?: boolean }) {
  const context = React.useContext(CanopyContext);
  const isMobile = useIsMobile();
  const ownerId = React.useId();

  React.useEffect(() => {
    if (!context?.setTitleOwner || !isMobile || !ownsTitle) return;
    context.setTitleOwner(ownerId);
    return () => context.setTitleOwner((current) => current === ownerId ? null : current);
  }, [context?.setTitleOwner, isMobile, ownsTitle, ownerId]);

  if (!context?.slot || !isMobile) return null;
  return createPortal(<div className="px-4 pb-6">{children}</div>, context.slot);
}
