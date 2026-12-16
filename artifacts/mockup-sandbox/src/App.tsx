import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { AppLayout, type RoleType } from "@/components/layout/AppLayout";
import { DemoBanner } from "@/components/layout/DemoBanner";
import { Dashboard } from "@/components/Dashboard";
import { ProfessorPortal } from "@/components/ProfessorPortal";
import { HODPortal } from "@/components/HODPortal";
import { AdminPortal } from "@/components/AdminPortal";
import { MochiErrorBoundary } from "@/components/MochiErrorBoundary";
import { LoginPage } from "@/components/LoginPage";
import { RegistrationPage } from "@/components/RegistrationPage";
import { PaymentStep } from "@/components/PaymentStep";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { CaseLogsPage } from "@/components/pages/CaseLogsPage";
import { ProcedureLogsPage } from "@/components/pages/ProcedureLogsPage";
import { AcademicLogsPage } from "@/components/pages/AcademicLogsPage";
import { ConferencesPage } from "@/components/pages/ConferencesPage";
import { PostingsPage } from "@/components/pages/PostingsPage";
import { AttendancePage } from "@/components/pages/AttendancePage";
import { MilestonesPage } from "@/components/pages/MilestonesPage";
import { ThesisPage } from "@/components/pages/ThesisPage";
import { CertificationsPage } from "@/components/pages/CertificationsPage";
import { AwardsPage } from "@/components/pages/AwardsPage";
import { ClinicalWorksPage } from "@/components/pages/ClinicalWorksPage";
import { AssessmentsPage } from "@/components/pages/AssessmentsPage";
import { SummaryPage } from "@/components/pages/SummaryPage";
import { PrintableLogbook } from "@/components/pages/PrintableLogbook";
import { PrivacyPolicyPage } from "@/components/pages/PrivacyPolicyPage";
import { GrievanceOfficerPage } from "@/components/pages/GrievanceOfficerPage";
import { DataRightsPage } from "@/components/pages/DataRightsPage";
import { ProfilePage } from "@/components/pages/ProfilePage";
import { LogbookPage } from "@/components/pages/LogbookPage";
import { NotificationsPage } from "@/components/pages/NotificationsPage";
import { NameChangeNotificationPage } from "@/components/pages/NameChangeNotificationPage";
import { getCurrentUser, clearSession, getToken, saveToken, saveCurrentUser, SESSION_EXPIRED_EVENT, SESSION_USER_CHANGED_EVENT,
  SUBSCRIPTION_EXPIRED_EVENT, type UserSession } from "@/lib/session";
import { DEMO_SESSION_CHANGED_EVENT } from "@/lib/demoSession";
import { DEMO_DEPARTMENT_CHANGED_EVENT, demoDepartmentProfiles } from "@/lib/demoDepartments";
import { apiGet, apiPost, fetchMeWithToken } from "@/lib/apiClient";
import { countDraftsForCurrentUser, installOutboxSessionWipe, wipeAllDrafts, wipeDraftsOfOtherUsers } from "@/lib/offline/outbox";
import { DepartmentProvider, useDepartment } from "@/lib/department-context";
import { startSessionKeepalive } from "@/lib/session-keepalive";
import { useMobileViewport } from "@/hooks/use-mobile-viewport";

import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";

import { modules as discoveredModules } from "./.generated/mockup-components";

const TrainingBook = lazy(() => import("@/components/pages/TrainingBook"));
const PsychiatryStudentPages = lazy(() => import("@/components/pages/PsychiatryWorkspace").then((module) => ({ default: module.PsychiatryStudentPages })));

type ModuleMap = Record<string, () => Promise<Record<string, unknown>>>;

function _resolveComponent(
  mod: Record<string, unknown>,
  name: string,
): ComponentType | undefined {
  const fns = Object.values(mod).filter(
    (v) => typeof v === "function",
  ) as ComponentType[];
  return (
    (mod.default as ComponentType) ||
    (mod.Preview as ComponentType) ||
    (mod[name] as ComponentType) ||
    fns[fns.length - 1]
  );
}

function PreviewRenderer({
  componentPath,
  modules,
}: {
  componentPath: string;
  modules: ModuleMap;
}) {
  const [Component, setComponent] = useState<ComponentType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    setComponent(null);
    setError(null);

    async function loadComponent(): Promise<void> {
      const key = `./components/mockups/${componentPath}.tsx`;
      const loader = modules[key];
      if (!loader) {
        setError(`No component found at ${componentPath}.tsx`);
        return;
      }

      try {
        const mod = await loader();
        if (cancelled) {
          return;
        }
        const name = componentPath.split("/").pop()!;
        const comp = _resolveComponent(mod, name);
        if (!comp) {
          setError(
            `No exported React component found in ${componentPath}.tsx\n\nMake sure the file has at least one exported function component.`,
          );
          return;
        }
        setComponent(() => comp);
      } catch (e) {
        if (cancelled) {
          return;
        }

        const message = e instanceof Error ? e.message : String(e);
        setError(`Failed to load preview.\n${message}`);
      }
    }

    void loadComponent();

    return () => {
      cancelled = true;
    };
  }, [componentPath, modules]);

  if (error) {
    return (
      <div className="mx-auto my-8 max-w-2xl rounded-2xl border border-card-edge bg-white p-6 text-sm text-ink shadow-sm" role="alert">
        <p className="font-semibold text-ink">Preview unavailable</p>
        <p className="mt-2 whitespace-pre-wrap text-soft-ink">{error}</p>
      </div>
    );
  }

  if (!Component) return null;

  return <Component />;
}

function getBasePath(): string {
  return import.meta.env.BASE_URL.replace(/\/$/, "");
}

function getPreviewPath(): string | null {
  const basePath = getBasePath();
  const { pathname } = window.location;
  const local =
    basePath && pathname.startsWith(basePath)
      ? pathname.slice(basePath.length) || "/"
      : pathname;
  const match = local.match(/^\/preview\/(.+)$/);
  return match ? match[1] : null;
}

function App() {
  useMobileViewport();
  const [location, setLocation] = useLocation();
  const previewPath = getPreviewPath();
  const [currentUser, setCurrentUser] = useState(() => getCurrentUser());
  const sessionGenerationRef = useRef(0);
  
  const activeRole: RoleType = (() => {
    if (currentUser?.role === "hod") return "HOD";
    if (currentUser?.role === "professor") return "Faculty";
    return "Student";
  })();
  
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => window.sessionStorage.getItem("elogbook-authenticated") === "true"
  );
  const [authScreen, setAuthScreen] = useState<"login" | "register">("login");
  const [sessionExpired, setSessionExpired] = useState(false);
  const [impersonationError, setImpersonationError] = useState(false);

  const isImpersonationHandoff = new URLSearchParams(window.location.search).get("impersonation") === "pending";
  const [checkingSession, setCheckingSession] = useState(!!getToken() || isImpersonationHandoff);

  useEffect(() => {
    const syncCurrentUser = () => setCurrentUser(getCurrentUser());
    const syncSessionUser = () => {
      sessionGenerationRef.current += 1;
      setCurrentUser(getCurrentUser());
    };
    window.addEventListener(DEMO_DEPARTMENT_CHANGED_EVENT, syncCurrentUser);
    window.addEventListener(DEMO_SESSION_CHANGED_EVENT, syncCurrentUser);
    window.addEventListener(SESSION_USER_CHANGED_EVENT, syncSessionUser);
    return () => {
      window.removeEventListener(DEMO_DEPARTMENT_CHANGED_EVENT, syncCurrentUser);
      window.removeEventListener(DEMO_SESSION_CHANGED_EVENT, syncCurrentUser);
      window.removeEventListener(SESSION_USER_CHANGED_EVENT, syncSessionUser);
    };
  }, []);

  useEffect(() => installOutboxSessionWipe(), []);

  useEffect(() => {
    const root = document.documentElement;
    if (currentUser?.isDemoMode) {
      const accent = demoDepartmentProfiles.find((profile) => profile.id === currentUser.departmentId)?.accent ?? "var(--gothos-forest)";
      root.style.setProperty("--demo-accent", accent);
      root.setAttribute("data-demo-mode", "true");
    } else {
      root.style.removeProperty("--demo-accent");
      root.removeAttribute("data-demo-mode");
    }
  }, [currentUser?.departmentId, currentUser?.isDemoMode]);
  
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has("impersonationToken")) {
      urlParams.delete("impersonationToken");
      const newUrl = window.location.pathname + (urlParams.toString() ? `?${urlParams.toString()}` : "") + window.location.hash;
      window.history.replaceState(null, "", newUrl);
    }

    const stripImpersonationParam = () => {
      const currentParams = new URLSearchParams(window.location.search);
      if (currentParams.has("impersonation")) {
        currentParams.delete("impersonation");
        const cleanedUrl = window.location.pathname + (currentParams.toString() ? `?${currentParams.toString()}` : "") + window.location.hash;
        window.history.replaceState(null, "", cleanedUrl);
      }
    };

    const runBootstrap = () => {
      if (!getToken()) { setCurrentUser(null); setIsAuthenticated(false); setCheckingSession(false); return; }

      apiGet("/api/auth/me").then((user) => {
        sessionStorage.setItem("elogbook-user", JSON.stringify(user));
        window.sessionStorage.setItem("elogbook-authenticated", "true");
        setCurrentUser(user);
        setIsAuthenticated(true);
        void wipeDraftsOfOtherUsers(user);
      }).catch(() => { clearSession(); setCurrentUser(null); setIsAuthenticated(false); }).finally(() => setCheckingSession(false));
    };

    if (urlParams.get("impersonation") !== "pending") {
      runBootstrap();
      return;
    }

    let cancelled = false;
    let settled = false;
    let timeoutId: number | undefined;
    const opener = window.opener;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };

    const failHandoff = () => {
      if (cancelled) return;
      clearSession();
      stripImpersonationParam();
      setCurrentUser(null);
      setIsAuthenticated(false);
      setImpersonationError(true);
      setCheckingSession(false);
    };

    const onMessage = (event: MessageEvent) => {
      if (
        settled ||
        cancelled ||
        event.source !== opener ||
        event.origin !== window.location.origin ||
        event.data?.type !== "elogbook-impersonation-token" ||
        typeof event.data.token !== "string"
      ) {
        return;
      }
      settled = true;
      cleanup();
      window.opener = null;
      const receivedToken = event.data.token;

      fetchMeWithToken(receivedToken)
        .then((me) => {
          if (cancelled) return;
          if (me?.impersonated !== true) {
            failHandoff();
            return;
          }
          saveToken(receivedToken);
          sessionStorage.setItem("elogbook-login-summary-pending", "true");
          stripImpersonationParam();
          runBootstrap();
        })
        .catch(() => {
          failHandoff();
        });
    };

    if (!opener) {
      failHandoff();
      return;
    }

    window.addEventListener("message", onMessage);
    // Outlast ~60 s API cold start on the admin tab's impersonate call; parent closes this tab on failure.
    timeoutId = window.setTimeout(() => {
      if (settled || cancelled) return;
      settled = true;
      cleanup();
      window.opener = null;
      failHandoff();
    }, 120_000);

    try {
      opener.postMessage({ type: "elogbook-impersonation-ready" }, window.location.origin);
    } catch {
      settled = true;
      cleanup();
      window.opener = null;
      failHandoff();
    }

    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !currentUser || currentUser.isDemoMode) return;
    let active = true;
    let inFlight = false;
    const refreshSession = () => {
      if (!active || inFlight || document.visibilityState !== "visible") return;
      const generation = sessionGenerationRef.current;
      const token = getToken();
      const accountId = currentUser.id;
      if (!token) return;
      inFlight = true;
      apiGet("/api/auth/me").then((fresh: any) => {
        if (!active || generation !== sessionGenerationRef.current || getToken() !== token
          || getCurrentUser()?.isDemoMode || fresh?.id !== accountId) return;
        const stored = getCurrentUser();
        if (!stored || stored.name !== fresh.name || stored.role !== fresh.role
          || stored.departmentId !== fresh.departmentId || stored.departmentName !== fresh.departmentName
          || stored.collegeId !== fresh.collegeId || stored.collegeName !== fresh.collegeName
          || stored.studentProfileId !== fresh.studentProfileId || stored.accessExpiresAt !== fresh.accessExpiresAt
          || stored.impersonated !== fresh.impersonated || stored.testRoles?.join() !== fresh.testRoles?.join()) {
          saveCurrentUser(fresh);
        }
      }).catch(() => {
        // The shared API client already handles expired sessions; transient focus refreshes
        // leave the last known identity visible and retry on the next focus.
      }).finally(() => { inFlight = false; });
    };
    window.addEventListener("focus", refreshSession);
    document.addEventListener("visibilitychange", refreshSession);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshSession);
      document.removeEventListener("visibilitychange", refreshSession);
    };
  }, [isAuthenticated, currentUser?.id]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const stopKeepalive = startSessionKeepalive();
    const onExpired = () => {
      setCurrentUser(null);
      setIsAuthenticated(false);
      setSessionExpired(true);
      setLocation("/");
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => { stopKeepalive(); window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired); };
  }, [isAuthenticated, setLocation]);

  // Shown from an effect so the sign-in screen's toaster is mounted before the message is sent.
  useEffect(() => {
    if (!sessionExpired || isAuthenticated) return;
    toast.error("Your session expired. Please sign in again.");
    setSessionExpired(false);
  }, [sessionExpired, isAuthenticated]);

  useEffect(() => {
    if (!impersonationError || isAuthenticated) return;
    toast.error("This sign-in link is not valid. Please sign in.");
    setImpersonationError(false);
  }, [impersonationError, isAuthenticated]);

  if (previewPath) {
    return (
      <PreviewRenderer
        componentPath={previewPath}
        modules={discoveredModules}
      />
    );
  }

  if (checkingSession) return <p className="p-10" role="status">Checking your session…</p>;

  if (location === "/privacy-policy") return <PrivacyPolicyPage />;
  if (location === "/grievance-officer") return <GrievanceOfficerPage />;
  if (location === "/data-rights") return <DataRightsPage />;

  if (!isAuthenticated) {
    if (authScreen === "register") {
      return (
        <>
          <RegistrationPage
            onBack={() => setAuthScreen("login")}
            onRegistered={() => {
              setAuthScreen("login");
            }}
          />
          <Toaster position="top-right" />
        </>
      );
    }
    return (
      <>
        <LoginPage
          onRegister={() => setAuthScreen("register")}
          onSignIn={() => {
            window.sessionStorage.setItem("elogbook-authenticated", "true");
            const signedInUser = getCurrentUser();
            setCurrentUser(signedInUser);
            setIsAuthenticated(true);
            void wipeDraftsOfOtherUsers(signedInUser);
          }}
        />
        <Toaster position="top-right" />
      </>
    );
  }

  if (currentUser?.role === "admin") {
    if (location === "/profile") return <ProfilePage adminShell />;
    if (location === "/notifications" || location.startsWith("/notifications/")) return <AccessDeniedPage />;
    return (
      <>
        <AdminPortal
          onSignOut={() => {
            void apiPost("/api/auth/logout", {}).catch(() => {});
            clearSession();
            setCurrentUser(null);
            setIsAuthenticated(false);
            setLocation("/");
          }}
        />
        <Toaster position="top-right" />
      </>
    );
  }

  const renewalAvailable = currentUser?.role === "student" && !currentUser.isDemoMode && !currentUser.impersonated && !currentUser.testRoles;
  if (location === "/subscription/renew") {
    if (!renewalAvailable) return <Redirect to="/" replace />;
    const leave = () => setLocation("/", { replace: true });
    return <PaymentStep key={currentUser.id} accountId={currentUser.id} onExit={leave} onPaid={() => {
      const token = getToken();
      void apiGet<UserSession>("/api/auth/me").then((fresh) => {
        if (getToken() === token && getCurrentUser()?.id === fresh.id) saveCurrentUser(fresh);
      }).catch(() => {}).finally(() => {
        if (getToken() !== token) return;
        leave();
        toast.success("Subscription renewed");
      });
    }} />;
  }

  const completeDepartmentSignOut = () => {
    void apiPost("/api/auth/logout", {}).catch(() => {});
    clearSession();
    setCurrentUser(null);
    setIsAuthenticated(false);
    setLocation("/");
  };

  return (
    <DepartmentProvider key={currentUser?.isDemoMode ? `demo-${currentUser.departmentId}-${currentUser.role}-${currentUser.studentProfileId ?? "staff"}` : "live"} departmentId={currentUser?.departmentId ?? null}>
    <DepartmentWorkspace
      activeRole={activeRole}
      demo={Boolean(currentUser?.isDemoMode)}
      accessNotice={renewalAvailable && currentUser.accessExpiresAt ? <SubscriptionNotice expiry={currentUser.accessExpiresAt}
        onRenew={() => setLocation("/subscription/renew")} /> : null}
      onPasswordChanged={completeDepartmentSignOut}
      onSignOut={async () => {
        let count: number | null = null;
        try {
          count = await countDraftsForCurrentUser();
        } catch {
          count = null;
        }
        const confirmMessage =
          count === null
            ? "Unsent entries on this phone could not be checked. Signing out may delete them. Sign out anyway?"
            : count > 0
              ? `${count} ${count === 1 ? "entry" : "entries"} waiting to send will be deleted from this phone. Sign out anyway?`
              : null;
        if (confirmMessage && !window.confirm(confirmMessage)) {
          return;
        }
        await wipeAllDrafts().catch(() => {});
        completeDepartmentSignOut();
      }}
    >
      <Switch>
      <Route path="/profile">{() => <ProfilePage />}</Route>
      <Route path="/notifications/name-changes/:notificationId">{(params) => <NameChangeNotificationPage notificationId={params.notificationId} />}</Route>
      <Route path="/notifications">{() => activeRole === "HOD" ? <NotificationsPage /> : <AccessDeniedPage />}</Route>
      {/* Psychiatry entries now sit inside Pending verification; old links land there. */}
      <Route path="/psychiatry/reviews">{() => activeRole === "Faculty" || activeRole === "HOD" ? <Redirect to="/review-queue" replace /> : <Redirect to="/" />}</Route>
      <Route>
      {activeRole === "Faculty" && (
        <ProfessorPortal />
      )}
      {activeRole === "HOD" && (
        <HODPortal key={currentUser?.departmentId} />
      )}
      {activeRole === "Student" && (
        <Switch>
          <Route path="/">{() => <Dashboard />}</Route>
          <Route path="/dashboard">{() => <Dashboard />}</Route>
          <Route path="/progress">{() => <Dashboard mobileView="progress" />}</Route>
          <Route path="/logbook">{() => <LogbookPage />}</Route>
          <Route path="/mochi">{() => null}</Route>
          <Route path="/cases">{() => <FeatureGate hiddenBy="hideCaseLogs"><CaseLogsPage /></FeatureGate>}</Route>
          <Route path="/procedures">{() => <FeatureGate hiddenBy="hideProcedureLogs"><ProcedureLogsPage /></FeatureGate>}</Route>
          <Route path="/clinical-works">{() => <FeatureGate requires="clinicalWorks"><ClinicalWorksPage /></FeatureGate>}</Route>
          <Route path="/academics/:category">{(params) => <AcademicLogsPage key={`${currentUser?.departmentId}-${params.category}`} categoryId={params.category} />}</Route>
          <Route path="/academics">{() => <AcademicLogsPage key={`${currentUser?.departmentId}-all`} />}</Route>
          <Route path="/conferences" component={ConferencesPage} />
          <Route path="/postings">{() => <FeatureGate hiddenBy="hidePostings"><PostingsPage mochiWrite /></FeatureGate>}</Route>
          <Route path="/attendance" component={AttendancePage} />
          <Route path="/assessments" component={AssessmentsPage} />
          <Route path="/summary">{() => <FeatureGate requires="summaryPage"><SummaryPage /></FeatureGate>}</Route>
          <Route path="/milestones" component={MilestonesPage} />
          <Route path="/thesis" component={ThesisPage} />
          <Route path="/certifications" component={CertificationsPage} />
          <Route path="/awards" component={AwardsPage} />
          <Route path="/psychiatry">{() => <Redirect to="/" replace />}</Route>
          <Route path="/psychiatry/*">{() => <FeatureGate requires="psychiatryWorkspace"><Suspense fallback={<p role="status" className="p-6 text-sm text-helper">Loading your Psychiatry logbook…</p>}><PsychiatryStudentPages /></Suspense></FeatureGate>}</Route>
          <Route>{() => <Dashboard />}</Route>
        </Switch>
      )}
      </Route>
      </Switch>
    </DepartmentWorkspace>
    {currentUser?.role === "student" && !currentUser.isDemoMode && <SubscriptionRenewalPrompt key={currentUser.id}
      onRenew={renewalAvailable ? () => setLocation("/subscription/renew") : undefined} />}
    </DepartmentProvider>
  );
}

function SubscriptionRenewalPrompt({ onRenew }: { onRenew?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const prompt = () => setOpen(true);
    window.addEventListener(SUBSCRIPTION_EXPIRED_EVENT, prompt);
    return () => window.removeEventListener(SUBSCRIPTION_EXPIRED_EVENT, prompt);
  }, []);
  return <AlertDialog open={open} onOpenChange={setOpen}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{onRenew ? "Renew your subscription" : "Subscription expired"}</AlertDialogTitle>
        <AlertDialogDescription>Your subscription has expired. You can still view and download your logbook.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{onRenew ? "Keep viewing" : "Close"}</AlertDialogCancel>
        {onRenew && <AlertDialogAction onClick={onRenew}>Renew</AlertDialogAction>}
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

function SubscriptionNotice({ expiry, onRenew }: { expiry: string; onRenew: () => void }) {
  const [now, setNow] = useState(Date.now);
  const expiresAt = Date.parse(expiry);
  const opensAt = expiresAt - 30 * 24 * 60 * 60 * 1000;
  const nextTransition = now < opensAt ? opensAt : now < expiresAt ? expiresAt : null;
  useEffect(() => {
    if (nextTransition === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(nextTransition - Date.now(), 2147483647)));
    return () => window.clearTimeout(timer);
  }, [nextTransition, now]);
  if (!Number.isFinite(expiresAt) || now < opensAt) return null;
  const expired = now >= expiresAt;
  return <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-border bg-status px-4 py-3 text-sm text-status-foreground print:hidden">
    <p>{expired ? "Your subscription has expired. You can still view and download your logbook." :
      `Your subscription expires on ${new Date(expiresAt).toLocaleDateString(undefined, { dateStyle: "medium" })}.`}</p>
    <Button type="button" onClick={onRenew}>Renew</Button>
  </div>;
}

function DepartmentWorkspace({ activeRole, demo, accessNotice, onSignOut, onPasswordChanged, children }: {
  activeRole: RoleType; demo: boolean; accessNotice: ReactNode; onSignOut: () => void; onPasswordChanged: () => void; children: ReactNode;
}) {
  const { config } = useDepartment();
  const [location, setLocation] = useLocation();
  if (location === "/leave-approvals") return <Redirect to="/" replace />;
  const book = !demo && config?.enabledFeatures?.trainingBook === true;
  const student = activeRole === "Student";
  if (book && student && location === "/training-archive/print") return <PrintableLogbook />;
  const registers: Record<string,string> = {
    "/logbook":"", "/cases":"cases", "/procedures":"procedures", "/postings":"units",
    "/academics":"", "/awards":"portfolio", "/conferences":"events", "/thesis":"thesis"
  };
  if (book && student && Object.hasOwn(registers,location)) {
    return <Redirect to={"/training-book" + (registers[location] ? "/" + registers[location] : "")} replace />;
  }
  const bookPage = book && (location === "/training-book" || location.startsWith("/training-book/"));
  const renderBook = (print=false) => <Suspense fallback={<p role="status">Loading training records…</p>}>
    <TrainingBook key={location} role={activeRole} path={location} print={print} />
  </Suspense>;
  if (book && student && location === "/print") return renderBook(true);
  if (activeRole === "Student" && config?.enabledFeatures?.psychiatryWorkspace === true) {
    if (location === "/cases") return <Redirect to="/psychiatry/short-cases" replace />;
    if (location === "/print") return <Redirect to="/psychiatry/summary" replace />;
  }
  if (location === "/print" && activeRole === "Student") {
    return <>{demo && <div className="print:hidden sticky top-0 z-50 bg-card px-3 py-2 shadow-sm"><DemoBanner /></div>}<PrintableLogbook /></>;
  }
  return (
    <AppLayout activeRole={activeRole} onSignOut={onSignOut} onPasswordChanged={onPasswordChanged}>
      {accessNotice}
      <MochiErrorBoundary scope="workspace" resetKey={location} onNavigateHome={() => setLocation("/")}>
        {bookPage ? renderBook() : book && student && location === "/training-archive" ? <>
          <div className="flex flex-wrap gap-4 p-4">
            <button onClick={() => setLocation("/training-book")}>← Paediatrics registers</button>
            <button onClick={() => setLocation("/training-archive/print")}>Print earlier records</button>
          </div>
          <LogbookPage />
        </> : <>
          {book && ["/", "/dashboard", "/review-queue", "/profile", "/assessments", "/attendance"].includes(location) &&
            <button className="m-3 min-h-11 rounded-xl bg-forest px-5 py-2 font-semibold text-white"
              onClick={() => setLocation("/training-book")}>{student ? "Open Paediatrics logbook" : "Paediatrics reviews and posting reports"}</button>}
          {children}
        </>}
      </MochiErrorBoundary>
    </AppLayout>
  );
}

function AccessDeniedPage() {
  return (
    <main className="mx-auto max-w-3xl p-6">
      <div role="alert" className="overflow-hidden rounded-2xl border border-card-edge bg-white shadow-sm">
        <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-forest via-emerald-500 to-teal-400" />
        <div className="p-6">
          <h1 className="text-xl font-bold text-ink">Access unavailable</h1>
          <p className="mt-2 text-sm text-soft-ink">These saved name-change notices are available to the current department HOD.</p>
        </div>
      </div>
    </main>
  );
}

function FeatureGate({ hiddenBy, requires, children }: { hiddenBy?: string; requires?: string; children: ReactNode }) {
  const features = useDepartment().config?.enabledFeatures ?? {};
  if ((hiddenBy && features[hiddenBy]) || (requires && !features[requires])) return <Redirect to="/" />;
  return <>{children}</>;
}

export default App;
