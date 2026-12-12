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
import { getCurrentLogCreateScope, type LogCreateActionId } from "@/lib/log-create-navigation";
import { clearRelog, queueRelog } from "@/lib/quick-relog";
import { RecentRelogList } from "@/components/RecentRelogList";
import { useIsMobile } from "@/hooks/use-mobile";

type NavIcon = React.ComponentType<{ className?: string }>;
export type MobileAddLogOption = {
  id: string;
  label: string;
  href: string;
  action: LogCreateActionId;
  icon: NavIcon;
  hint?: string;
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
const ACTION_HINTS: Partial<Record<LogCreateActionId, string>> = {
  case: "Record a clinical case",
  procedure: "Record a procedure",
  "clinical-work": "Record clinical work",
  academic: "Record an academic activity",
  conference: "Record a conference",
  posting: "Record a posting",
  award: "Record an award",
  certification: "Record a certification",
  thesis: "Update thesis details",
};
const OPTION_TINTS = ["bg-sage text-forest", "bg-mint/40 text-forest", "bg-canopy-ochre/50 text-ink"];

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

function MochiTabIcon({ active }: { active: boolean }) {
  const base = import.meta.env.BASE_URL;
  return (
    <span data-mobile-nav-icon aria-hidden="true" className={`mochi-nav-figure relative z-[1] grid h-8 w-11 place-items-center rounded-full ${active ? "is-active" : ""}`}>
      <img
        src={`${base}mochi/${active ? "risen" : "peep"}.png`}
        alt=""
        className={active ? "mochi-nav-image mochi-nav-image-active" : "mochi-nav-image"}
      />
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
  onAddLogSelect?: (option: MobileAddLogOption) => void;
  facultyAttendanceAvailable?: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  const isMobile = useIsMobile();
  const reducedMotion = useReducedMotion();
  const [addOpen, setAddOpen] = React.useState(false);
  const attendanceUnavailableId = React.useId();
  React.useEffect(() => {
    setAddOpen(false);
    setOpenMobile(false);
  }, [location, departmentKey, role, switching, setOpenMobile]);
  React.useEffect(() => {
    if (!isMobile) setAddOpen(false);
  }, [isMobile]);
  React.useEffect(() => {
    const open = (event: Event) => {
      if (role !== "Student" || switching || !addLogOptions.length) return;
      const action = (event as CustomEvent<{ action?: string }>).detail?.action;
      const matchingOption = action ? addLogOptions.find((option) => option.action === action) : undefined;
      if (matchingOption && onAddLogSelect) {
        onAddLogSelect(matchingOption);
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
          {isMochi ? <MochiTabIcon active={false} /> : <TabIcon icon={Icon} />}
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
        {isMochi ? <MochiTabIcon active={active} /> : <TabIcon icon={Icon} active={active} />}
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
            {role === "Student" && (
              <RecentRelogList
                options={addLogOptions}
                onSelect={(option, type, values) => {
                  setAddOpen(false);
                  queueRelog(type, values, getCurrentLogCreateScope());
                  onAddLogSelect?.(option);
                }}
              />
            )}
            <div className="space-y-2">
              {role === "Student"
                ? addLogOptions.map((option, index) => (
                    <motion.button
                      type="button"
                      key={option.id}
                      onClick={() => {
                        setAddOpen(false);
                        clearRelog();
                        onAddLogSelect?.(option);
                      }}
                      className={sheetItem}
                      initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 28, delay: index * 0.025 }}
                    >
                      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${OPTION_TINTS[index % OPTION_TINTS.length]}`}>
                        <option.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold">{option.label}</span>
                        {(option.hint || ACTION_HINTS[option.action]) && <span className="mt-0.5 block truncate text-xs font-normal text-helper">{option.hint || ACTION_HINTS[option.action]}</span>}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-helper" aria-hidden="true" />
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
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
