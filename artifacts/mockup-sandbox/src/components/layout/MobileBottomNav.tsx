import * as React from "react";
import { Link } from "wouter";
import {
  BookOpen,
  ChartNoAxesCombined,
  ChevronRight,
  Home,
  MoreHorizontal,
  Plus,
  Settings2,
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
import {
  mobileNavigationItems,
  navigationIsActive,
} from "@/lib/academic-navigation";
import { MOBILE_ADD_LOG_EVENT } from "@/lib/mobile-ui";
import type { LogCreateActionId } from "@/lib/log-create-navigation";
import { useIsMobile } from "@/hooks/use-mobile";

type BottomNavItem = {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
  activePaths?: string[];
  badge?: string;
};
export type MobileAddLogOption = {
  id: string;
  label: string;
  href: string;
  action: LogCreateActionId;
  icon: React.ComponentType<{ className?: string }>;
};

const shortLabels: Record<string, string> = {
  Dashboard: "Home",
  "Evaluation Queue": "Reviews",
  "Review Queue": "Reviews",
  "Student Progress": "Residents",
};
function groupFor(item: BottomNavItem) {
  if (["/", "/dashboard", "/roster"].includes(item.href)) return "Overview";
  if (/review|mentee|student-access|professors/.test(item.href))
    return "People & reviews";
  if (
    /assessment|milestone|thesis|certification|award|attendance|requirements/.test(
      item.href,
    )
  )
    return "Progress & requirements";
  return "Logbook";
}

export function MobileBottomNav({
  role,
  items,
  location,
  departmentKey,
  switching = false,
  hasCustomOrder = false,
  addLogOptions = [],
  onAddLogSelect,
}: {
  role: "Student" | "Faculty" | "HOD";
  items: BottomNavItem[];
  location: string;
  departmentKey: number;
  switching?: boolean;
  hasCustomOrder?: boolean;
  addLogOptions?: MobileAddLogOption[];
  onAddLogSelect?: (option: MobileAddLogOption) => void;
}) {
  const { setOpenMobile } = useSidebar();
  const isMobile = useIsMobile();
  const [panel, setPanel] = React.useState<"logs" | "add" | "more" | null>(
    null,
  );
  React.useEffect(() => {
    setPanel(null);
    setOpenMobile(false);
  }, [location, departmentKey, role, switching, setOpenMobile]);
  React.useEffect(() => {
    if (!isMobile) setPanel(null);
  }, [isMobile]);
  React.useEffect(() => {
    const open = () => {
      if (role === "Student" && !switching && addLogOptions.length)
        setPanel("add");
    };
    window.addEventListener(MOBILE_ADD_LOG_EVENT, open);
    return () => window.removeEventListener(MOBILE_ADD_LOG_EVENT, open);
  }, [role, switching, addLogOptions.length]);
  const slots = switching
    ? []
    : mobileNavigationItems(role, items, hasCustomOrder);
  const facultySlots = slots
    .filter((item) => !["/assessments", "/requirements"].includes(item.href))
    .slice(0, 3);
  const logItems = switching
    ? []
    : items.filter((item) => groupFor(item) === "Logbook");
  const groups = [
    "Overview",
    "Logbook",
    "People & reviews",
    "Progress & requirements",
  ];
  const cell =
    "mobile-nav-cell flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  const icon = (Icon: BottomNavItem["icon"], active = false) => (
    <span
      data-mobile-nav-icon
      className={`grid h-8 w-11 place-items-center rounded-full ${active ? "bg-mist text-forest" : "text-helper"}`}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
    </span>
  );
  const navLink = (item: BottomNavItem) => {
    const active = navigationIsActive(location, item);
    return (
      <li key={item.href} className="flex min-w-0 flex-1">
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          data-demo-target={`nav:${item.href}`}
          data-demo-navigation-href={item.href}
          className={`${cell} ${active ? "text-forest" : "text-helper"}`}
        >
          {icon(item.icon, active)}
          <span className="max-w-full truncate px-1">
            {shortLabels[item.title] ?? item.title}
          </span>
        </Link>
      </li>
    );
  };
  const pageLink = (item: BottomNavItem) => (
    <Link
      key={item.href}
      href={item.href}
      data-demo-target={`nav:${item.href}`}
      data-demo-navigation-href={item.href}
      aria-current={navigationIsActive(location, item) ? "page" : undefined}
      onClick={() => setPanel(null)}
      className={`flex min-h-14 items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium ${navigationIsActive(location, item) ? "bg-mist text-forest" : "text-ink hover:bg-mist"}`}
    >
      <item.icon className="h-5 w-5 shrink-0 text-forest" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">{item.title}</span>
      {item.badge && (
        <span className="rounded-full bg-sage px-2 py-1 text-xs text-forest">
          {item.badge}
        </span>
      )}
      <ChevronRight
        className="h-4 w-4 shrink-0 text-helper"
        aria-hidden="true"
      />
    </Link>
  );
  return (
    <>
      <nav
        aria-label="Main pages"
        className="mobile-bottom-nav print-hidden fixed inset-x-0 bottom-0 z-40 border-t border-line-soft bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex min-h-16">
          {role === "Student" ? (
            <>
              {navLink({
                title: "Home",
                href: "/",
                icon: Home,
                activePaths: ["/dashboard"],
              })}
              <li className="flex min-w-0 flex-1">
                <button
                  type="button"
                  disabled={switching || !logItems.length}
                  onClick={() => setPanel("logs")}
                  aria-haspopup="dialog"
                  aria-expanded={panel === "logs"}
                  className={`${cell} text-helper disabled:opacity-40`}
                >
                  {icon(
                    BookOpen,
                    logItems.some((item) => navigationIsActive(location, item)),
                  )}
                  <span>Logs</span>
                </button>
              </li>
              <li className="flex min-w-0 flex-1">
                <button
                  type="button"
                  aria-label="Add log"
                  disabled={switching || !addLogOptions.length}
                  onClick={() => setPanel("add")}
                  aria-haspopup="dialog"
                  aria-expanded={panel === "add"}
                  className={`${cell} text-forest disabled:opacity-40`}
                >
                  <span className="grid h-10 w-10 place-items-center rounded-2xl bg-forest text-white shadow-sm">
                    <Plus className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span>Add</span>
                </button>
              </li>
              {navLink({
                title: "Progress",
                href: "/progress",
                icon: ChartNoAxesCombined,
              })}
            </>
          ) : (
            facultySlots.map(navLink)
          )}
          <li className="flex min-w-0 flex-1">
            <button
              type="button"
              disabled={switching}
              data-demo-target="mobile-more"
              onClick={() => setPanel("more")}
              aria-label="More pages"
              aria-haspopup="dialog"
              aria-expanded={panel === "more"}
              className={`${cell} text-helper`}
            >
              {icon(MoreHorizontal)}
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>
      <Drawer
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        <DrawerContent className="mobile-navigation-sheet max-h-[85dvh] border-line-soft bg-white px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <DrawerHeader className="relative px-1 pb-4 text-left">
            <DrawerTitle className="text-xl font-semibold text-ink">
              {panel === "add"
                ? "Add to your logbook"
                : panel === "logs"
                  ? "Your logbook"
                  : "All pages"}
            </DrawerTitle>
            <DrawerDescription className="pr-10 text-sm text-helper">
              {panel === "add"
                ? "Choose the work you want to record."
                : "Pages available in your department."}
            </DrawerDescription>
            <DrawerClose
              aria-label="Close menu"
              className="absolute right-0 top-2 grid h-11 w-11 place-items-center rounded-full bg-mist text-forest"
            >
              <X className="h-5 w-5" />
            </DrawerClose>
          </DrawerHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {panel === "add" ? (
              <div className="space-y-1">
                {addLogOptions.map((option) => (
                  <button
                    type="button"
                    key={option.id}
                    onClick={() => {
                      setPanel(null);
                      onAddLogSelect?.(option);
                    }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-ink hover:bg-mist"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-mist text-forest">
                      <option.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {option.label}
                    </span>
                    <Plus className="h-4 w-4 text-helper" aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : panel === "logs" ? (
              <div className="space-y-1">{logItems.map(pageLink)}</div>
            ) : (
              groups.map((group) => {
                const groupItems = switching
                  ? []
                  : items.filter((item) => groupFor(item) === group);
                return groupItems.length ? (
                  <section key={group} className="mb-4">
                    <h3 className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-helper">
                      {group}
                    </h3>
                    {groupItems.map(pageLink)}
                  </section>
                ) : null;
              })
            )}
            {panel === "more" && (
              <div className="mt-3 border-t border-line-soft pt-3">
                <Link
                  href="/profile"
                  onClick={() => setPanel(null)}
                  className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium text-ink"
                >
                  <Settings2 className="h-5 w-5 text-forest" />
                  My profile
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setPanel(null);
                    setOpenMobile(true);
                  }}
                  className="min-h-12 w-full rounded-xl px-3 text-left text-sm font-medium text-forest"
                >
                  Account & sign out
                </button>
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
