import { useRef } from "react";
import { Link } from "wouter";
import { Plus, X, type LucideIcon } from "lucide-react";
import { PSYCHIATRY_BASE, psychiatryNavigation, psychiatryPages } from "@workspace/api-zod";
import { SHORT_CASES_PATH } from "@/components/pages/PsychiatryShortCasesPage";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";

export type PsychiatryAddOption = {
  key: string;
  label: string;
  hint: string;
  href: string;
};

export type PsychiatryAddGroup = {
  label: string;
  options: PsychiatryAddOption[];
};

export function psychiatryAddGroups(): PsychiatryAddGroup[] {
  return psychiatryNavigation
    .map((group) => ({
      label: group.label,
      options: group.links.flatMap(([key, label]): PsychiatryAddOption[] => {
        if (key === "short-cases") {
          return [{ key: "short-cases", label, hint: "Add short case", href: `${SHORT_CASES_PATH}/new` }];
        }
        if (key === "psy") {
          return Object.entries(psychiatryPages)
            .filter(([pageKey]) => pageKey.startsWith("psy-"))
            .map(([pageKey, page]) => ({
              key: pageKey,
              label,
              hint: page.add,
              href: `${PSYCHIATRY_BASE}/${pageKey}/new`,
            }));
        }
        if (Object.hasOwn(psychiatryPages, key)) {
          const page = psychiatryPages[key];
          if (page) {
            return [{
              key,
              label,
              hint: page.add,
              href: `${PSYCHIATRY_BASE}/${key}/new`,
            }];
          }
        }
        return [];
      }),
    }))
    .filter((group) => group.options.length > 0);
}

export function PsychiatryAddSheet({
  open,
  onOpenChange,
  iconFor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  iconFor: (section: string) => LucideIcon;
}) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const groups = psychiatryAddGroups();

  return (
    <Drawer open={open} onOpenChange={onOpenChange} autoFocus>
      <DrawerContent
        className="mobile-navigation-sheet max-h-[85dvh] border-teal-100 bg-white px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DrawerHeader className="relative px-1 pb-3 text-left">
          <DrawerTitle className="pr-12 text-xl font-semibold text-slate-900">
            Add to your logbook
          </DrawerTitle>
          <DrawerDescription className="pr-12 text-sm text-slate-600">
            Choose what you want to record.
          </DrawerDescription>
          <DrawerClose
            aria-label="Close"
            className="absolute right-0 top-2 grid h-11 w-11 place-items-center rounded-full bg-[#edf8f4] text-teal-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </DrawerClose>
        </DrawerHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {groups.map((group) => (
            <section key={group.label} className="mb-4">
              <h3 className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                {group.label}
              </h3>
              {group.options.map((option) => {
                const Icon = iconFor(option.key.startsWith("psy-") ? "psy" : option.key);
                return (
                  <Link
                    key={option.key}
                    href={option.href}
                    onClick={() => onOpenChange(false)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-teal-50"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#edf8f4] text-teal-800">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block text-sm font-medium text-slate-900">{option.label}</span>
                      <span className="block text-xs text-slate-600">{option.hint}</span>
                    </span>
                    <Plus className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  </Link>
                );
              })}
            </section>
          ))}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
