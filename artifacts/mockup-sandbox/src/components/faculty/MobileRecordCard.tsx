import * as React from "react";

// Phone replacement for one table row. Presentation only.
export function MobileRecordCard({ title, subtitle, badge, fields, children }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  fields?: Array<[label: string, value: React.ReactNode] | false>;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-xl border border-line-soft bg-white p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words">
          <p className="whitespace-pre-wrap text-sm font-bold text-ink">{title}</p>
          {subtitle && <div className="text-xs text-helper">{subtitle}</div>}
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
      {fields && (
        <dl className="grid grid-cols-2 gap-2">
          {fields.map((field) => field && (
            <div key={field[0]} className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-helper">{field[0]}</dt>
              <dd className="break-words text-xs text-ink">{field[1]}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
}

export function MobileRecordError({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-6 text-center text-sm font-medium text-status-foreground [&_button]:min-h-[44px]">
      <span>{message}</span>
      {action}
    </div>
  );
}

export function MobileRecordEmpty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-helper">{children}</p>;
}
