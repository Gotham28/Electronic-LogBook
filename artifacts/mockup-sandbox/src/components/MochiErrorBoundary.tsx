import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronDown, Home, LifeBuoy, RefreshCcw } from "lucide-react";
import { ArogyaCharacter } from "@/components/arogya/ArogyaCharacter";
import { openSupportWidget } from "@/components/SupportWidget";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type MochiBoundaryScope = "root" | "workspace" | "print";

export const CHUNK_RELOAD_STORAGE_KEY = "elogbook-chunk-reload-at";
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  /chunkloaderror/i,
  /loading (?:css )?chunk/i,
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
];

function getSessionStorage(): Storage | undefined {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return undefined;
}

function getSafePathname(): string {
  try {
    if (typeof window !== "undefined" && window.location?.pathname) {
      return sanitizePathname(window.location.pathname);
    }
  } catch {
    // Ignore inaccessible location.
  }
  return "/";
}

export function sanitizePathname(pathname?: string | null): string {
  const withoutQuery = (pathname || "/").split(/[?#]/)[0]?.trim() || "/";
  const normalized = withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
  // Redact purely numeric path segments so record IDs never appear in support references.
  return normalized.replace(/\/\d+(?=\/|$)/g, "/:id");
}

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === "object" && "name" in error && typeof error.name === "string"
      ? error.name
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : typeof error === "object" && "message" in error && typeof error.message === "string"
          ? error.message
          : "";
  const combined = `${name} ${message}`.trim();
  if (!combined) return false;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

export function formatSafeErrorRef(scope: string, now: Date | number = new Date()): string {
  const cleanScope = scope.toUpperCase().replace(/[^A-Z0-9]/g, "") || "APP";
  const date = now instanceof Date ? now : new Date(now);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    safeDate.getUTCFullYear(),
    pad(safeDate.getUTCMonth() + 1),
    pad(safeDate.getUTCDate()),
  ].join("") +
    "-" +
    [
      pad(safeDate.getUTCHours()),
      pad(safeDate.getUTCMinutes()),
      pad(safeDate.getUTCSeconds()),
    ].join("");
  return `ERR-${cleanScope}-${stamp}`;
}

export function shouldAttemptChunkReload(now: number = Date.now()): boolean {
  const storage = getSessionStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    if (!raw) return true;
    const lastAttempt = Number(raw);
    if (!Number.isFinite(lastAttempt) || lastAttempt <= 0) return true;
    return now - lastAttempt >= CHUNK_RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function markChunkReloadAttempt(now: number = Date.now()): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Ignore storage quota / security errors.
  }
}

function MochiAvatar({
  working = false,
  size = 64,
}: {
  working?: boolean;
  size?: number;
}) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const haloSize = size + 24;

  return (
    <div
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: haloSize, height: haloSize }}
    >
      {working ? (
        <motion.svg
          viewBox="0 0 88 88"
          className="pointer-events-none absolute inset-0 h-full w-full text-forest"
          animate={shouldReduceMotion ? undefined : { rotate: 360 }}
          transition={
            shouldReduceMotion
              ? undefined
              : { repeat: Infinity, duration: 9, ease: "linear" }
          }
        >
          <circle
            cx="44"
            cy="44"
            r="39"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.5"
            strokeDasharray="6 6"
          />
          <circle cx="44" cy="5" r="2.5" fill="currentColor" fillOpacity="0.75" />
          <path
            d="M78 44 L80.5 41.5 L83 44 L80.5 46.5 Z"
            fill="currentColor"
            fillOpacity="0.65"
          />
          <circle cx="12" cy="64" r="2" fill="currentColor" fillOpacity="0.55" />
        </motion.svg>
      ) : (
        <>
          <div className="pointer-events-none absolute inset-2 rounded-full border border-forest/15 bg-mist/60" />
          <motion.svg
            viewBox="0 0 88 88"
            className="pointer-events-none absolute inset-0 h-full w-full text-forest"
            animate={
              shouldReduceMotion
                ? undefined
                : { opacity: [0.55, 0.95, 0.55], scale: [0.98, 1.02, 0.98] }
            }
            transition={
              shouldReduceMotion
                ? undefined
                : { repeat: Infinity, duration: 3.6, ease: "easeInOut" }
            }
          >
            <path
              d="M73 15 L75 11.5 L77 15 L80.5 17 L77 19 L75 22.5 L73 19 L69.5 17 Z"
              fill="currentColor"
              fillOpacity="0.45"
            />
            <circle cx="14" cy="24" r="2" fill="currentColor" fillOpacity="0.35" />
            <circle cx="17" cy="69" r="1.75" fill="currentColor" fillOpacity="0.3" />
          </motion.svg>
        </>
      )}
      <ArogyaCharacter
        state="working"
        initialState="working"
        size={size}
        decorative
      />
    </div>
  );
}

export interface MochiRecoveryCardProps {
  phase?: "working" | "recovered_prompt";
  scope?: MochiBoundaryScope;
  title?: string;
  description?: string;
  safeRef?: string;
  onTryAgain?: () => void;
  onGoToDashboard?: () => void;
  showDashboardAction?: boolean;
  className?: string;
}

export function MochiRecoveryCard({
  phase = "recovered_prompt",
  scope = "workspace",
  title,
  description,
  safeRef,
  onTryAgain,
  onGoToDashboard,
  showDashboardAction,
  className,
}: MochiRecoveryCardProps) {
  const [showReference, setShowReference] = React.useState(false);
  const [resolvedRef] = React.useState(() => safeRef || formatSafeErrorRef(scope));
  const pathname = getSafePathname();
  const isWorking = phase === "working";
  const shouldShowDashboard =
    showDashboardAction !== undefined
      ? showDashboardAction
      : pathname !== "/" || Boolean(onGoToDashboard && scope !== "root");

  const resolvedTitle =
    title ??
    (isWorking
      ? "Mochi is loading the latest update..."
      : scope === "print"
        ? "Print view hit a brief snag"
        : "This view hit a brief snag");

  const resolvedDescription =
    description ??
    (isWorking
      ? "A newer version of the logbook is available. Refreshing smoothly — your saved entries are safe."
      : "Your saved logbook entries are safe. Try reloading this view, or return to the dashboard.");

  const handleGoToDashboard = () => {
    if (onGoToDashboard) {
      onGoToDashboard();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  };

  const handleTryAgain = () => {
    if (onTryAgain) {
      onTryAgain();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  return (
    <div
      role={isWorking ? "status" : "alert"}
      aria-live={isWorking ? "polite" : "assertive"}
      className={cn(
        "mx-auto my-4 w-full max-w-lg overflow-hidden rounded-2xl border border-card-edge bg-white/95 shadow-sm backdrop-blur-sm sm:my-8",
        className
      )}
    >
      <div
        aria-hidden="true"
        className="h-1 w-full bg-gradient-to-r from-forest via-emerald-500 to-teal-400"
      />
      <div className="flex flex-col items-center px-4 py-6 text-center sm:px-8 sm:py-8">
        <MochiAvatar working={isWorking} size={72} />

        <h2 className="mt-4 text-lg font-bold tracking-tight text-ink">
          {resolvedTitle}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-soft-ink">
          {resolvedDescription}
        </p>

        {!isWorking && (
          <>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                type="button"
                onClick={handleTryAgain}
                className="bg-forest text-white hover:bg-deep"
              >
                <RefreshCcw className="mr-2 h-4 w-4" />
                Try again
              </Button>

              {shouldShowDashboard && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleGoToDashboard}
                  className="border-line text-ink hover:bg-mist"
                >
                  <Home className="mr-2 h-4 w-4" />
                  Go to Dashboard
                </Button>
              )}

              <Button
                type="button"
                variant="ghost"
                onClick={(event) =>
                  openSupportWidget({ category: "bug", trigger: event.currentTarget })
                }
                className="text-soft-ink hover:bg-mist hover:text-ink"
              >
                <LifeBuoy className="mr-2 h-4 w-4" />
                Report issue
              </Button>
            </div>

            <div className="mt-6 w-full border-t border-line-soft pt-4 text-left">
              <button
                type="button"
                aria-expanded={showReference}
                onClick={() => setShowReference((prev) => !prev)}
                className="mx-auto flex items-center gap-1.5 text-xs font-medium text-helper transition-colors hover:text-ink"
              >
                <span>Reference for support</span>
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 transition-transform",
                    showReference && "rotate-180"
                  )}
                />
              </button>
              {showReference && (
                <div className="mt-3 rounded-xl border border-line-soft bg-mist/70 px-3.5 py-2.5 text-center font-mono text-xs text-soft-ink">
                  <div>{resolvedRef}</div>
                  <div className="mt-0.5 text-[11px] text-helper">
                    Route: {pathname}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export interface MochiErrorBoundaryProps {
  scope: MochiBoundaryScope;
  resetKey?: string;
  onNavigateHome?: () => void;
  children: React.ReactNode;
}

interface MochiErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  reloadingChunk: boolean;
  safeRef: string;
}

export class MochiErrorBoundary extends React.Component<
  MochiErrorBoundaryProps,
  MochiErrorBoundaryState
> {
  private reloadTimer: number | undefined;

  constructor(props: MochiErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      isChunkError: false,
      reloadingChunk: false,
      safeRef: "",
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<MochiErrorBoundaryState> {
    return {
      hasError: true,
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: unknown, _errorInfo: React.ErrorInfo) {
    const safeRef = formatSafeErrorRef(this.props.scope);
    const chunk = isChunkLoadError(error);

    // Log only non-PII scope/reference metadata (AGENTS.md §8).
    console.warn("[MochiErrorBoundary]", {
      scope: this.props.scope,
      ref: safeRef,
      chunkError: chunk,
    });

    if (chunk && shouldAttemptChunkReload()) {
      markChunkReloadAttempt();
      this.setState({ safeRef, reloadingChunk: true });
      if (typeof window !== "undefined") {
        this.reloadTimer = window.setTimeout(() => {
          window.location.reload();
        }, 650);
      }
      return;
    }

    this.setState({ safeRef, reloadingChunk: false });
  }

  componentDidUpdate(prevProps: MochiErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.handleReset();
    }
  }

  componentWillUnmount() {
    if (this.reloadTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(this.reloadTimer);
    }
  }

  private handleReset = () => {
    if (this.reloadTimer !== undefined && typeof window !== "undefined") {
      window.clearTimeout(this.reloadTimer);
      this.reloadTimer = undefined;
    }
    this.setState({
      hasError: false,
      isChunkError: false,
      reloadingChunk: false,
      safeRef: "",
    });
  };

  private handleGoToDashboard = () => {
    this.handleReset();
    if (this.props.onNavigateHome) {
      this.props.onNavigateHome();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const phase = this.state.reloadingChunk ? "working" : "recovered_prompt";
    const card = (
      <MochiRecoveryCard
        phase={phase}
        scope={this.props.scope}
        safeRef={this.state.safeRef || formatSafeErrorRef(this.props.scope)}
        title={
          this.state.reloadingChunk
            ? "Mochi is loading the latest update..."
            : this.state.isChunkError
              ? "Please reload to get the latest update"
              : undefined
        }
        description={
          this.state.reloadingChunk
            ? "A newer version of the logbook is available. Refreshing smoothly — your saved entries are safe."
            : this.state.isChunkError
              ? "This page was updated recently. Use Try again to load the newest version — your saved entries are safe."
              : undefined
        }
        onTryAgain={
          this.state.isChunkError
            ? () => {
                if (typeof window !== "undefined") window.location.reload();
              }
            : this.handleReset
        }
        onGoToDashboard={this.handleGoToDashboard}
        showDashboardAction={this.props.scope !== "root"}
      />
    );

    if (this.props.scope === "root" || this.props.scope === "print") {
      return (
        <div className="flex min-h-[70vh] items-center justify-center bg-mist/40 px-4 py-10">
          {card}
        </div>
      );
    }

    return <div className="px-4 py-6">{card}</div>;
  }
}

export interface MochiFetchErrorProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  secondaryAction?: { label: string; onClick: () => void };
  retrying?: boolean;
  compact?: boolean;
  scope?: string;
  className?: string;
}

export function MochiFetchError({
  title = "Unable to load this section",
  message,
  onRetry,
  retryLabel = "Try again",
  secondaryAction,
  retrying = false,
  compact = false,
  className,
}: MochiFetchErrorProps) {
  if (compact) {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-col gap-3 rounded-xl border border-status-border bg-white/95 px-3.5 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:px-4",
          className
        )}
      >
        <div className="flex items-center gap-3">
          <MochiAvatar working={retrying} size={36} />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">
              {retrying ? "Mochi is reconnecting..." : title}
            </p>
            <p className="text-xs text-soft-ink">{message}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onRetry && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={retrying}
              onClick={onRetry}
              className="border-line text-ink hover:bg-mist"
            >
              <RefreshCcw className={cn("mr-1.5 h-3.5 w-3.5", retrying && "animate-spin")} />
              {retrying ? "Retrying..." : retryLabel}
            </Button>
          )}
          {secondaryAction && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={secondaryAction.onClick}
              className="border-line text-ink hover:bg-mist"
            >
              {secondaryAction.label}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={(event) =>
              openSupportWidget({ category: "bug", trigger: event.currentTarget })
            }
            className="text-helper hover:bg-mist hover:text-ink"
          >
            <LifeBuoy className="mr-1.5 h-3.5 w-3.5" />
            Report issue
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={cn(
        "mx-auto flex min-h-[34vh] w-full max-w-lg flex-col items-center justify-center rounded-2xl border border-card-edge bg-white/95 px-4 py-6 text-center shadow-sm sm:min-h-[38vh] sm:p-8",
        className
      )}
    >
      <MochiAvatar working={retrying} size={64} />
      <h3 className="mt-4 text-base font-bold text-ink">
        {retrying ? "Mochi is reconnecting..." : title}
      </h3>
      <p className="mt-1.5 max-w-md text-sm text-soft-ink">{message}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        {onRetry && (
          <Button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="bg-forest text-white hover:bg-deep"
          >
            <RefreshCcw className={cn("mr-2 h-4 w-4", retrying && "animate-spin")} />
            {retrying ? "Retrying..." : retryLabel}
          </Button>
        )}
        {secondaryAction && (
          <Button
            type="button"
            variant="outline"
            onClick={secondaryAction.onClick}
            className="border-line text-ink hover:bg-mist"
          >
            {secondaryAction.label}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={(event) =>
            openSupportWidget({ category: "bug", trigger: event.currentTarget })
          }
          className="border-line text-ink hover:bg-mist"
        >
          <LifeBuoy className="mr-2 h-4 w-4" />
          Report issue
        </Button>
      </div>
    </div>
  );
}
