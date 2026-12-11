import * as React from "react";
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
  /** A heading the (+) sheet groups this option under (the Psychiatry workspace sets one). */
  group?: string;
  /** A shorter name for the option's tile. */
  shortLabel?: string;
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
  "mobile-nav-cell flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const sheetItem =
  "flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-ink hover:bg-mist";

function TabIcon({ icon: Icon, active = false }: { icon: NavIcon; active?: boolean }) {
  return (
    <span
      data-mobile-nav-icon
      className={`grid h-8 w-11 place-items-center rounded-full ${active ? "bg-mist text-forest" : "text-helper"}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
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
    const open = () => {
      if (role === "Student" && !switching && addLogOptions.length) setAddOpen(true);
    };
    window.addEventListener(MOBILE_ADD_LOG_EVENT, open);
    return () => window.removeEventListener(MOBILE_ADD_LOG_EVENT, open);
  }, [role, switching, addLogOptions.length]);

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
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-forest text-white shadow-sm">
            <Icon className="h-6 w-6" aria-hidden="true" />
          </span>
          <span>{tab.label}</span>
        </button>
      );
    }

    const target = mobileTabRoute(role, tab.id);
    // Any tab is inert while the department switches.
    if (!target || switching) {
      return (
        <button
          type="button"
          disabled={switching}
          className={`${cell} text-helper disabled:opacity-40`}
        >
          <TabIcon icon={Icon} />
          <span className="max-w-full truncate px-1">{tab.label}</span>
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
        className={`${cell} ${active ? "text-forest" : "text-helper"}`}
      >
        <TabIcon icon={Icon} active={active} />
        <span className="max-w-full truncate px-1">{tab.label}</span>
      </Link>
    );
  };

  return (
    <>
      <nav
        aria-label="Main pages"
        className="mobile-bottom-nav print-hidden fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex min-h-16">
          {navigationTabsForRole(role).map((tab) => (
            <li key={tab.id} className="flex min-w-0 flex-1">
              {renderTab(tab)}
            </li>
          ))}
        </ul>
      </nav>
      <Drawer open={addOpen} onOpenChange={setAddOpen}>
        <DrawerContent className="mobile-navigation-sheet max-h-[85dvh] border-line-soft bg-white px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <DrawerHeader className="relative px-1 pb-4 text-left">
            <DrawerTitle className="text-xl font-semibold text-ink">
              {role === "Student" ? "Add to your logbook" : "Add"}
            </DrawerTitle>
            <DrawerDescription className="pr-10 text-sm text-helper">
              {role === "Student" ? "Choose the work you want to record." : "Choose what you want to do."}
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
            {role === "Student" && addLogOptions.some((option) => option.group) ? (
              // Log types that come in groups (the Psychiatry workspace) show as small tiles under
              // their group's heading, instead of one long list.
              <div className="space-y-5 pb-2">
                {[...new Set(addLogOptions.map((option) => option.group ?? ""))].map((group) => (
                  <section key={group} aria-label={group || "Other"}>
                    {group && <h3 className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.08em] text-helper">{group}</h3>}
                    <div className="grid grid-cols-3 gap-2">
                      {addLogOptions.filter((option) => (option.group ?? "") === group).map((option) => (
                        <button
                          type="button"
                          key={option.id}
                          aria-label={option.label}
                          onClick={() => {
                            setAddOpen(false);
                            clearRelog();
                            onAddLogSelect?.(option);
                          }}
                          className="flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-2xl border border-line-soft bg-white px-1.5 py-3 text-center transition-all hover:border-forest/40 hover:bg-mist/50 active:scale-[0.97]"
                        >
                          <span className="grid h-9 w-9 place-items-center rounded-xl bg-mist text-forest">
                            <option.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                          </span>
                          <span className="line-clamp-2 text-xs font-semibold leading-tight text-ink">{option.shortLabel ?? option.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
            <div className="space-y-1">
              {role === "Student"
                ? addLogOptions.map((option) => (
                    <button
                      type="button"
                      key={option.id}
                      onClick={() => {
                        setAddOpen(false);
                        clearRelog();
                        onAddLogSelect?.(option);
                      }}
                      className={sheetItem}
                    >
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
                        <option.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1 break-words">{option.label}</span>
                      <Plus className="h-4 w-4 text-helper" aria-hidden="true" />
                    </button>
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
