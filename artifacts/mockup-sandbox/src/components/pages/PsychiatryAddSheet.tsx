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

const PSY_ACTION_LABELS: Record<string, string> = {
  "psy-intervention": "Intervention",
  "psy-assessment": "Assessment",
  "psy-month": "Monthly sign-off",
};

type CompactCard = {
  title: string;
  iconKey: string;
  items: Array<PsychiatryAddOption & { displayLabel: string }>;
};

const CLINICAL_CARD_GROUPS: Array<{ title: string; iconKey: string; keys: readonly string[] }> = [
  { title: "Case logs", iconKey: "short-cases", keys: ["short-cases", "long"] },
  { title: "Monthly logs", iconKey: "opd", keys: ["opd", "ward", "cl", "emer"] },
  { title: "Clinical psychology", iconKey: "psy", keys: ["psy-intervention", "psy-assessment", "psy-month"] },
  { title: "Community & procedures", iconKey: "comm", keys: ["comm", "proc"] },
];

function buildSheetSections(groups: PsychiatryAddGroup[]): Array<{ label: string; cards: CompactCard[] }> {
  return groups.map((group) => {
    const byKey = new Map(group.options.map((option) => [option.key, option]));
    const toItem = (option: PsychiatryAddOption) => ({
      ...option,
      displayLabel: PSY_ACTION_LABELS[option.key] ?? option.label,
    });

    if (group.label === "Clinical") {
      const assignedKeys = new Set<string>();
      const cards: CompactCard[] = CLINICAL_CARD_GROUPS.flatMap(({ title, iconKey, keys }) => {
        const items = keys.flatMap((key) => {
          const option = byKey.get(key);
          if (!option) return [];
          assignedKeys.add(key);
          return [toItem(option)];
        });
        return items.length ? [{ title, iconKey, items }] : [];
      });
      const remaining = group.options.filter((option) => !assignedKeys.has(option.key)).map(toItem);
      if (remaining.length) {
        cards.push({ title: "Other clinical", iconKey: remaining[0].key, items: remaining });
      }
      return { label: group.label, cards };
    }

    const firstKey = group.options[0]?.key ?? "home";
    return {
      label: group.label,
      cards: [{
        title: group.label,
        iconKey: firstKey.startsWith("psy-") ? "psy" : firstKey,
        items: group.options.map(toItem),
      }],
    };
  });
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
  const sections = buildSheetSections(psychiatryAddGroups());

  return (
    <Drawer open={open} onOpenChange={onOpenChange} autoFocus>
      <DrawerContent
        className="mobile-navigation-sheet max-h-[85dvh] border-line-soft bg-white px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
        onOpenAutoFocus={() => {
          returnFocusRef.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DrawerHeader className="relative px-1 pb-3 text-left">
          <DrawerTitle className="pr-12 font-display text-xl font-semibold text-ink">
            Add to your logbook
          </DrawerTitle>
          <DrawerDescription className="pr-12 text-sm text-helper">
            Choose what you want to record.
          </DrawerDescription>
          <DrawerClose
            aria-label="Close"
            className="absolute right-0 top-2 grid h-11 w-11 place-items-center rounded-full bg-mist text-forest transition-colors hover:bg-sage"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </DrawerClose>
        </DrawerHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain pb-2">
          {sections.map((section) => (
            <section key={section.label} className="space-y-2.5">
              <h3 className="px-1 text-[11px] font-bold uppercase tracking-[0.14em] text-helper">
                {section.label}
              </h3>
              <div className="space-y-2.5">
                {section.cards.map((card) => {
                  const Icon = iconFor(card.iconKey);
                  return (
                    <div key={card.title} className="rounded-2xl border border-line-soft bg-white p-3.5">
                      {card.title !== section.label && (
                        <div className="mb-2.5 flex items-center gap-2.5">
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-mist text-forest">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <h4 className="text-sm font-semibold text-ink">{card.title}</h4>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        {card.items.map((item, index) => {
                          const spanFull = card.items.length % 2 === 1 && index === card.items.length - 1;
                          return (
                            <Link
                              key={item.key}
                              href={item.href}
                              onClick={() => onOpenChange(false)}
                              className={`flex min-h-11 items-center justify-between gap-2 rounded-xl border border-line-soft bg-mist/40 px-3 py-2.5 text-sm font-medium text-ink transition-colors hover:border-forest/40 hover:bg-mist${spanFull ? " col-span-2" : ""}`}
                            >
                              <span className="min-w-0 break-words">{item.displayLabel}</span>
                              <Plus className="h-3.5 w-3.5 shrink-0 text-forest" aria-hidden="true" />
                            </Link>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
