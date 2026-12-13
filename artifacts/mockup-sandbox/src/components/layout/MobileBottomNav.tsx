import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Link } from "wouter";
import {
  BookOpen,
  Building2,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  Home,
  MessageCircle,
  MessageSquareText,
  Plus,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { navigationIsActive } from "@/lib/academic-navigation";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import { facultyAddActionRoute, mobileTabRoute } from "@/lib/mobile-nav-routes";
import {
  FACULTY_ADD_ACTIONS,
  navigationTabsForRole,
  type FacultyAddActionId,
  type NavigationContractRole,
  type NavigationTab,
  type NavigationTabId,
} from "@/lib/navigation-contract";
import { type LogCreateActionId } from "@/lib/log-create-navigation";
import { clearRelog } from "@/lib/quick-relog";
import { psychiatrySheetRank } from "@/lib/psychiatry-navigation";
import { useIsMobile } from "@/hooks/use-mobile";
import { nextIdleDelayMs, pickIdleAction, type MochiIdleAction } from "@/lib/mochi-idle";
import { MochiAnimation } from "@/components/arogya/MochiAnimation";

type NavIcon = React.ComponentType<{ className?: string }>;
export type MobileAddLogSource = "plus-sheet" | "mochi-coach";
export type MobileAddLogOption = {
  id: string;
  label: string;
  href: string;
  action: LogCreateActionId;
  icon: NavIcon;
  hint?: string;
  /** A heading the (+) sheet groups this option under (the Psychiatry workspace sets one). */
  group?: string;
  /** A shorter name for the option's tile. */
  shortLabel?: string;
  /** Art key (public/fresh/icon-<art>.png) for the option's tile. */
  art?: string;
  /** The Psychiatry section this option opens; the sheet orders its tiles by it. */
  psychiatrySection?: string;
};

const TAB_ICONS: Record<NavigationTabId, NavIcon> = {
  home: Home,
  logbook: BookOpen,
  add: Plus,
  mochi: MessageCircle,
  profile: UserRound,
  review: ClipboardCheck,
  residents: Users,
  members: Users,
  department: Building2,
};

const FACULTY_ADD_ICONS: Record<FacultyAddActionId, NavIcon> = {
  "add-assessment": ClipboardCheck,
  "mark-attendance": CalendarDays,
  "give-feedback": MessageSquareText,
};

const cell =
  "mobile-nav-cell relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const sheetItem =
  "flex min-h-16 w-full items-center gap-3 rounded-[20px] bg-white px-3 py-3 text-left text-sm font-medium text-ink shadow-sm hover:bg-white";
const OPTION_TINTS = ["bg-sage text-forest", "bg-mint/40 text-forest", "bg-canopy-ochre/50 text-ink"];
function freshIconKey(action: LogCreateActionId): string | undefined {
  if (action === "case" || action === "procedure" || action === "academic" || action === "posting") return action;
  if (action === "milestone-thesis" || action === "thesis") return "thesis";
  if (action === "milestone-certification" || action === "certification") return "certificate";
  return undefined;
}

function TabIcon({ icon: Icon, active = false }: { icon: NavIcon; active?: boolean }) {
  return (
    <span
      data-mobile-nav-icon
      className={`grid h-8 w-11 place-items-center rounded-full ${active ? "bg-sage text-forest" : "text-helper"}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
  );
}

function MochiTabIcon({ active, action }: { active: boolean; action?: MochiIdleAction }) {
  const base = import.meta.env.BASE_URL;
  const asset = action === "blink" ? "mochi-head-blink.png" : action === "yawn" ? "mochi-head-yawn.png" : "mochi-head-risen.png";
  return (
    <span data-mobile-nav-icon aria-hidden="true" className={`mochi-nav-figure relative z-[1] grid h-8 w-11 place-items-center rounded-full ${active ? "is-active" : ""}`}>
      <MochiAnimation clip="flyup" still={`${base}fresh/${asset}`} fallback={`${base}mochi/risen.png`} play={active} className={`mochi-nav-image${active ? " mochi-nav-image-active" : ""}`} />
    </span>
  );
}

export function MobileBottomNav({
  role,
  location,
  departmentKey,
  switching = false,
  addLogOptions = [],
  onAddLogSelect,
  facultyAttendanceAvailable = false,
}: {
  role: NavigationContractRole;
  location: string;
  departmentKey: number;
  switching?: boolean;
  addLogOptions?: MobileAddLogOption[];
  onAddLogSelect?: (option: MobileAddLogOption, source?: MobileAddLogSource) => void;
  facultyAttendanceAvailable?: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  const isMobile = useIsMobile();
  const reducedMotion = useReducedMotion();
  const [addOpen, setAddOpen] = React.useState(false);
  const [mochiAction, setMochiAction] = React.useState<MochiIdleAction | undefined>();
  const activeMochi = role === "Student" && navigationTabsForRole(role).some((tab) => tab.id === "mochi" && mobileTabRoute(role, tab.id) && navigationIsActive(location, mobileTabRoute(role, tab.id)!));
  const attendanceUnavailableId = React.useId();
  React.useEffect(() => {
    setAddOpen(false);
    setOpenMobile(false);
  }, [location, departmentKey, role, switching, setOpenMobile]);
  React.useEffect(() => {
    if (!isMobile) setAddOpen(false);
  }, [isMobile]);
  React.useEffect(() => {
    if (reducedMotion || !isMobile || role !== "Student" || activeMochi || switching) {
      setMochiAction(undefined);
      return;
    }
    let timer = 0;
    let clearAction = 0;
    let cancelled = false;
    const schedule = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        const action = pickIdleAction(Math.random);
        setMochiAction(action);
        clearAction = window.setTimeout(() => { setMochiAction(undefined); schedule(); }, action === "blink" ? 180 : 900);
      }, nextIdleDelayMs(Math.random));
    };
    const visibility = () => {
      window.clearTimeout(timer);
      window.clearTimeout(clearAction);
      setMochiAction(undefined);
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", visibility);
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(clearAction);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [activeMochi, isMobile, reducedMotion, role, switching]);
  React.useEffect(() => {
    const open = (event: Event) => {
      if (role !== "Student" || switching || !addLogOptions.length) return;
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      const matchingOption = action ? addLogOptions.find((option) => option.action === action) : undefined;
      if (matchingOption && onAddLogSelect) {
        onAddLogSelect(matchingOption, "mochi-coach");
        return;
      }
      setAddOpen(true);
    };
    window.addEventListener(MOBILE_ADD_LOG_EVENT, open);
    return () => window.removeEventListener(MOBILE_ADD_LOG_EVENT, open);
  }, [role, switching, addLogOptions, onAddLogSelect]);

  const renderTab = (tab: NavigationTab) => {
    const Icon = TAB_ICONS[tab.id];

    if (tab.kind === "add-sheet") {
      const disabled = switching || (role === "Student" && !addLogOptions.length);
      return (
        <button
          type="button"
          aria-label={role === "Student" ? "Add log" : tab.label}
          disabled={disabled}
          onClick={() => setAddOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={addOpen}
          className={`${cell} text-forest disabled:opacity-40`}
        >
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-deep text-white shadow-sm">
            {tab.id === "add" ? (
              <motion.span animate={{ rotate: addOpen ? 45 : 0 }} transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 24 }}>
                <Icon className="h-6 w-6" aria-hidden="true" />
              </motion.span>
            ) : <Icon className="h-6 w-6" aria-hidden="true" />}
          </span>
          <span className="px-0.5 text-[11px] tracking-tight">{tab.label}</span>
        </button>
      );
    }

    const target = mobileTabRoute(role, tab.id);
    const isMochi = tab.id === "mochi";
    // Any tab is inert while the department switches.
    if (!target || switching) {
      return (
        <button
          type="button"
          disabled={switching}
          className={`${cell} text-helper disabled:opacity-40 ${isMochi ? "mobile-nav-mochi" : ""}`}
        >
          {isMochi ? <MochiTabIcon active={false} action={mochiAction} /> : <TabIcon icon={Icon} />}
          <span className="max-w-full truncate px-0.5 text-[11px] tracking-tight">{tab.label}</span>
        </button>
      );
    }

    const active = navigationIsActive(location, target);
    return (
      <Link
        href={target.href}
        aria-current={active ? "page" : undefined}
        data-demo-target={`nav:${target.href}`}
        data-demo-navigation-href={target.href}
        className={`${cell} ${active ? "text-forest" : "text-helper"} ${isMochi ? "mobile-nav-mochi" : ""}`}
      >
        {isMochi ? <MochiTabIcon active={active} action={mochiAction} /> : <TabIcon icon={Icon} active={active} />}
        <span className={`max-w-full truncate px-0.5 text-[11px] tracking-tight ${isMochi && active ? "font-bold" : ""}`}>{tab.label}</span>
        {active && (
          <motion.span
            layoutId="mobile-nav-dot"
            aria-hidden="true"
            className="absolute bottom-1 h-1 w-1 rounded-full bg-forest"
            transition={reducedMotion ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          />
        )}
      </Link>
    );
  };

  return (
    <>
      <nav
        aria-label="Main pages"
        className="mobile-bottom-nav print-hidden fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="mobile-nav-list flex min-h-16">
          {navigationTabsForRole(role).map((tab) => (
            <li key={tab.id} className="flex min-w-0 flex-1">
              {renderTab(tab)}
            </li>
          ))}
        </ul>
      </nav>
      <Drawer open={addOpen} onOpenChange={setAddOpen}>
        <DrawerContent className="mobile-navigation-sheet max-h-[85dvh] rounded-t-[28px] border-line-soft bg-[var(--gothos-bg)] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <DrawerHeader className="relative px-1 pb-4 text-left">
          <DrawerTitle className="text-xl font-semibold text-ink">
              {role === "Student" ? "New log entry" : "Add"}
            </DrawerTitle>
            <DrawerDescription className="pr-10 text-sm text-helper">
              {role === "Student" ? "Choose what to log" : "Choose what you want to do."}
            </DrawerDescription>
            <DrawerClose
              aria-label="Close menu"
              className="absolute right-0 top-2 grid h-11 w-11 place-items-center rounded-full bg-mist text-forest"
            >
              <X className="h-5 w-5" />
            </DrawerClose>
          </DrawerHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {role === "Student" && addLogOptions.some((option) => option.group) ? (
              // Log types that come in groups (the Psychiatry workspace) show as small tiles under
              // their group's heading, instead of one long list.
              <div className="space-y-5 pb-2">
                {[...new Set(addLogOptions.map((option) => option.group ?? ""))].map((group) => (
                  <section key={group} aria-label={group || "Other"}>
                    {group && <h3 className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.08em] text-helper">{group}</h3>}
                    <div className="fp-add-grid">
                      {addLogOptions.filter((option) => (option.group ?? "") === group)
                        .sort((a, b) => psychiatrySheetRank(a.psychiatrySection ?? "") - psychiatrySheetRank(b.psychiatrySection ?? ""))
                        .map((option) => (
                        <button
                          type="button"
                          key={option.id}
                          aria-label={option.label}
                          onClick={() => {
                            setAddOpen(false);
                            clearRelog();
                            onAddLogSelect?.(option, "plus-sheet");
                          }}
                          className="fp-add-tile flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-2xl border border-line-soft bg-white px-1.5 py-3 text-center transition-all hover:border-forest/40 hover:bg-mist/50 active:scale-[0.97]"
                        >
                          <span className={`fp-add-icon grid h-14 w-14 shrink-0 place-items-center rounded-full text-forest ${option.art ? "" : "bg-sage"}`}>
                            {option.art && <img src={`${import.meta.env.BASE_URL}fresh/icon-${option.art}.png`} alt="" aria-hidden="true" onLoad={(event) => { const fallback = event.currentTarget.nextElementSibling as HTMLElement | null; if (fallback) fallback.style.display = "none"; }} onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                            <option.icon className="h-6 w-6" aria-hidden="true" />
                          </span>
                          <span className="line-clamp-2 text-xs font-semibold leading-tight text-ink">{option.shortLabel ?? option.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className={role === "Student" ? "fp-add-grid" : "space-y-2"}>
              {role === "Student"
                ? addLogOptions.map((option, index) => (
                    <motion.button
                      type="button"
                      key={option.id}
                      onClick={() => {
                        setAddOpen(false);
                        clearRelog();
                        onAddLogSelect?.(option, "plus-sheet");
                      }}
                      className={`${sheetItem} ${role === "Student" ? "fp-add-tile" : ""}`}
                      initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 28, delay: index * 0.025 }}
                    >
                      <span className={`fp-add-icon grid h-14 w-14 shrink-0 place-items-center rounded-full ${freshIconKey(option.action) ? "text-forest" : OPTION_TINTS[index % OPTION_TINTS.length]}`}>
                        {freshIconKey(option.action) && <img src={`${import.meta.env.BASE_URL}fresh/icon-${freshIconKey(option.action)}.png`} alt="" aria-hidden="true" onLoad={(event) => { const fallback = event.currentTarget.nextElementSibling as HTMLElement | null; if (fallback) fallback.style.display = "none"; }} onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                        <option.icon className="h-6 w-6" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block break-words text-center font-semibold">{option.label}</span>
                      </span>
                    </motion.button>
                  ))
                : FACULTY_ADD_ACTIONS.map((action) => {
                    const Icon = FACULTY_ADD_ICONS[action.id];
                    if (action.id === "mark-attendance" && !facultyAttendanceAvailable) {
                      return (
                        <button
                          key={action.id}
                          type="button"
                          disabled
                          aria-label={action.label}
                          aria-describedby={attendanceUnavailableId}
                          className={`${sheetItem} cursor-not-allowed text-helper hover:bg-transparent`}
                        >
                          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist">
                            <Icon className="h-5 w-5" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1 break-words">
                            {action.label}
                            <span id={attendanceUnavailableId} className="block text-xs">
                              Attendance is unavailable in this department.
                            </span>
                          </span>
                        </button>
                      );
                    }
                    return (
                      <Link
                        key={action.id}
                        href={facultyAddActionRoute(action.id)}
                        onClick={() => setAddOpen(false)}
                        className={sheetItem}
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1 break-words">{action.label}</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
                      </Link>
                    );
                  })}
            </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
