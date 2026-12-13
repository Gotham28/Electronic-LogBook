import * as React from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BookOpen, ChartNoAxesColumnIncreasing, CircleHelp, ClipboardCheck, HelpCircle, Mic, MicOff, SendHorizontal, X } from "lucide-react";
import { ArogyaCharacter, type ArogyaState } from "./ArogyaCharacter";
import { MochiAnimation } from "./MochiAnimation";
import { apiGet, apiPost, applyMochiAction, submitSupportTicket, undoMochiAction, type ArogyaAnswer, type ArogyaContextResponse } from "@/lib/apiClient";
import { openSupportWidget, registerArogyaPanelMount } from "@/components/SupportWidget";
import { useMochiDictation } from "@/hooks/use-mochi-dictation";
import { isDemoMode } from "@/lib/session";
import { AROGYA_CONTEXT_EVENT, AROGYA_OPEN_EVENT, type ArogyaSelectedContext } from "@/lib/arogya-context";
import { useDepartment } from "@/lib/department-context";
import { isPsychiatryShortCase } from "@workspace/api-zod";
import { AssistantAnswer, type MochiEditHandlers } from "./AssistantAnswer";
import { displayAssistantError } from "./assistantCopy";
import { playDemoSound } from "@/lib/demoSounds";
import { DemoTypedText } from "../demo-movie/DemoTypedText";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCurrentUser } from "@/hooks/use-current-user";

type RoleType = "Student" | "Faculty" | "HOD";
type ResidentOption = { id: number; name: string; registrationNumber?: string | null; batch?: string | null };

interface PanelNotifItem {
  id: string;
  text: string;
  href: string;
}

interface SnapshotLink {
  id: string;
  text: string;
  href: string;
}

interface ArogyaPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: RoleType;
  actorKey: string;
  workflowId?: string;
  studentProfileId?: number;
  notifItems: PanelNotifItem[];
  maintenanceNotice?: { title: string; message: string } | null;
  onNavigate: (href: string) => void;
  /** "bubble" is the floating launcher and popover; "page" fills the student Mochi page. */
  presentation?: "bubble" | "page";
}

function FreshMochiArt({ asset, fallback, className }: { asset: string; fallback: React.ReactNode; className?: string }) {
  const [missing, setMissing] = React.useState(false);

  return missing ? fallback : (
    <img src={`${import.meta.env.BASE_URL}fresh/${asset}.png`} alt="" className={className} onError={() => setMissing(true)} />
  );
}

export function ArogyaPanel({ open, onOpenChange, role, actorKey, workflowId, studentProfileId, notifItems, maintenanceNotice, onNavigate, presentation = "bubble" }: ArogyaPanelProps) {
  const isPage = presentation === "page";
  const isMobile = useIsMobile();
  const isPhonePage = isPage && isMobile;
  const currentUser = useCurrentUser();
  const [characterState, setCharacterState] = React.useState<ArogyaState>("idle");
  const [question, setQuestion] = React.useState("");
  const [messages, setMessages] = React.useState<{
    role: "user" | "arogya";
    text?: string;
    tips?: string[];
    error?: boolean;
    links?: SnapshotLink[];
    heading?: string;
    emptyText?: string;
    answer?: ArogyaAnswer;
  }[]>([]);
  const [assistantContext, setAssistantContext] = React.useState<ArogyaContextResponse | null>(null);
  const [contextError, setContextError] = React.useState<string | null>(null);
  const [residentOptions, setResidentOptions] = React.useState<ResidentOption[]>([]);
  const [residentsError, setResidentsError] = React.useState<string | null>(null);
  const [selectedResidentId, setSelectedResidentId] = React.useState("");
  const [selectedContext, setSelectedContext] = React.useState<ArogyaSelectedContext>({ studentId: studentProfileId });
  const requestSequence = React.useRef(0);
  const messageListRef = React.useRef<HTMLDivElement>(null);
  const pageRef = React.useRef<HTMLElement>(null);
  const composerRef = React.useRef<HTMLElement>(null);
  const wasOpen = React.useRef(false);
  const { refresh: refreshDepartment, config } = useDepartment();
  const [launcherHidden, setLauncherHidden] = React.useState(false);
  // Departments that hide training targets get no "My gaps" button and a plain progress prompt.
  const targetsHidden = config?.enabledFeatures?.hideTrainingTargets === true;
  // The Psychiatry workspace's Mochi tab uses a phone-first layout: one swipeable row of prompts, a
  // slim header and input, and the conversation filling the rest of the screen. Desktop is unchanged.
  const compact = isPage && config?.enabledFeatures?.psychiatryWorkspace === true;
  const clearConversation = () => {
    requestSequence.current++;
    setMessages([]);
    setQuestion("");
    setCharacterState("idle");
  };

  React.useEffect(() => registerArogyaPanelMount(), []);

  React.useEffect(() => {
    if (!isPhonePage || !open) return;
    const page = pageRef.current;
    const composer = composerRef.current;
    const viewport = window.visualViewport;
    if (!page || !composer) return;

    const reserveComposerSpace = () => {
      page.style.setProperty("--fp-mochi-composer-height", `${composer.offsetHeight}px`);
    };
    const observer = new ResizeObserver(reserveComposerSpace);
    observer.observe(composer);
    reserveComposerSpace();

    // On phones the onscreen keyboard can shrink the visual viewport alone.
    const updateViewportGap = () => {
      if (!viewport) return;
      const gap = document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
      page.style.setProperty("--fp-mochi-viewport-gap", `${Math.max(0, gap)}px`);
    };
    updateViewportGap();
    viewport?.addEventListener("resize", updateViewportGap);
    viewport?.addEventListener("scroll", updateViewportGap);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", updateViewportGap);
      viewport?.removeEventListener("scroll", updateViewportGap);
      page.style.removeProperty("--fp-mochi-composer-height");
      page.style.removeProperty("--fp-mochi-viewport-gap");
    };
  }, [isPhonePage, open]);

  React.useEffect(() => {
    if (!isPage || !isMobile || typeof window === "undefined" || messages.length === 0) return;
    const frame = window.requestAnimationFrame(() => {
      const list = messageListRef.current;
      if (!list) return;
      const userMessages = list.querySelectorAll<HTMLElement>('[data-mochi-role="user"]');
      const lastUserMessage = userMessages[userMessages.length - 1];
      lastUserMessage?.scrollIntoView({ block: "start", behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isPage, isMobile, messages.length]);

  React.useEffect(() => {
    if (isPage || !isMobile || typeof window === "undefined") {
      setLauncherHidden(false);
      return;
    }
    const scroller = document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]');
    if (!scroller) return;
    let previousTop = scroller.scrollTop;
    const onScroll = () => {
      if (open) {
        setLauncherHidden(false);
        previousTop = scroller.scrollTop;
        return;
      }
      const top = scroller.scrollTop;
      if (top < 72) setLauncherHidden(false);
      else if (top > previousTop + 4) setLauncherHidden(true);
      else if (top < previousTop - 4) setLauncherHidden(false);
      previousTop = top;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [isPage, isMobile, open]);

  React.useEffect(() => {
    if (open) setLauncherHidden(false);
  }, [open]);

  const appendDictatedText = React.useCallback((transcript: string) => {
    const nextPart = transcript.trim();
    if (!nextPart) return;
    setQuestion((prev) => {
      if (!prev) return nextPart;
      return /\s$/.test(prev) ? `${prev}${nextPart}` : `${prev} ${nextPart}`;
    });
  }, []);

  const dictation = useMochiDictation({
    onFinalTranscript: appendDictatedText,
    enabled: open,
  });

  // Department edits exist for the HOD only. After an apply or undo the department wording and settings
  // are reloaded so the new wording shows without a page refresh. The department is never sent.
  const editHandlers = React.useMemo<MochiEditHandlers | undefined>(() => role === "HOD" && !isDemoMode() ? {
    onApply: async (proposal) => { const result = await applyMochiAction(proposal); void refreshDepartment(); return result; },
    onUndo: async (auditId) => { const result = await undoMochiAction(auditId); void refreshDepartment(); return result; },
    // The ticket text is the HOD's own question, edited by them; Mochi writes none of it.
    onTicket: (message) => submitSupportTicket({ category: "feature_request", message, pageUrl: window.location.pathname }),
  } : undefined, [role, refreshDepartment]);

  React.useEffect(() => {
    let cancelled = false;
    dictation.abort();
    setAssistantContext(null);
    setContextError(null);
    setResidentOptions([]);
    setResidentsError(null);
    setMessages([]);
    setQuestion("");
    setCharacterState("idle");
    setSelectedResidentId("");
    setSelectedContext({ studentId: studentProfileId });
    requestSequence.current++;
    if (isDemoMode()) {
      setAssistantContext({ mode: "legacy", role: role === "Student" ? "student" : role === "Faculty" ? "professor" : "hod", departmentLabel: "Demo department", workflows: [], actions: [], knowledgeVersion: "demo", capabilitySignature: "demo" });
      return () => { cancelled = true; };
    }
    void apiGet<ArogyaContextResponse>("/api/arogya/context").then(async (context) => {
      if (cancelled) return;
      setAssistantContext(context);
      if (context.mode === "v2" && role !== "Student") {
        try {
          const students = await apiGet<ResidentOption[]>("/api/appraisals/students");
          if (!cancelled) setResidentOptions(Array.isArray(students) ? students : []);
        } catch (error: any) {
          if (!cancelled) setResidentsError(error?.data?.error || error?.message || "Resident list is unavailable for record checks.");
        }
      }
    }).catch((error: any) => {
      if (!cancelled) setContextError(displayAssistantError(error?.data?.error || error?.message, "Mochi could not load its role and department settings."));
    });
    return () => { cancelled = true; };
  }, [actorKey, role, studentProfileId]);

  React.useEffect(() => {
    const handleSelection = (event: Event) => {
      requestSequence.current++;
      setCharacterState("idle");
      const detail = (event as CustomEvent<ArogyaSelectedContext | null>).detail;
      if (!detail) {
        setSelectedContext({ studentId: studentProfileId });
        setSelectedResidentId("");
        return;
      }
      setSelectedContext({ ...detail });
      if (detail.studentId !== undefined) setSelectedResidentId(String(detail.studentId));
    };
    window.addEventListener(AROGYA_CONTEXT_EVENT, handleSelection);
    return () => window.removeEventListener(AROGYA_CONTEXT_EVENT, handleSelection);
  }, [studentProfileId]);

  const handleRevealDone = React.useCallback(() => {
    setCharacterState((current) => current === "talking" ? "idle" : current);
  }, []);

  React.useEffect(() => {
    if (characterState !== "talking" || !isDemoMode()) return undefined;
    playDemoSound("pop");
    
    const isTypingResponse = messages.length > 0 && messages[messages.length - 1].role === "arogya" && (messages[messages.length - 1].text || messages[messages.length - 1].tips);
    
    if (!isTypingResponse) {
      const timer = window.setTimeout(() => {
        setCharacterState((current) => current === "talking" ? "idle" : current);
      }, 1200);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [characterState, messages]);

  React.useEffect(() => {
    const justOpened = open && !wasOpen.current;
    wasOpen.current = open;
    if (justOpened && !isDemoMode()) {
      void apiPost("/api/arogya/usage", { eventType: "panel_open" }).catch(() => {});
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return undefined;
    // A prompt shortcut opens Mochi with its question already in flight; the greeting must not hide that.
    setCharacterState((current) => current === "thinking" ? current : "waving");
    const timer = setTimeout(() => setCharacterState((current) => current === "waving" ? "idle" : current), 1500);
    return () => clearTimeout(timer);
  }, [open]);

  const handleWhatsDue = () => {
    // Snapshot at click time so a later bell change does not rewrite history (req 5)
    const snapshot = notifItems.slice();
    setMessages((prev) => [
      ...prev,
      { role: "user", text: "What's due?" },
      {
        role: "arogya",
        heading: "App notification snapshot — items that need your attention:",
        links: snapshot,
      },
    ]);
    if (isDemoMode()) setCharacterState("talking");
  };

  const handlePendingReviews = () => {
    // Snapshot filtered at click time (req 5)
    const snapshot = notifItems.filter((i) => i.id === "faculty_queue");
    setMessages((prev) => [
      ...prev,
      { role: "user", text: "My pending reviews" },
      {
        role: "arogya",
        heading: "App notification snapshot — pending reviews:",
        links: snapshot,
      },
    ]);
    if (isDemoMode()) setCharacterState("talking");
  };

  // Student chips that read the resident's own record. No model call; a failed read shows an error, never zeros.
  const showRecordSummary = async (
    label: string,
    failure: string,
    load: () => Promise<{ heading: string; links: SnapshotLink[]; emptyText?: string }>,
  ) => {
    if (characterState === "thinking") return;
    setMessages((prev) => [...prev, { role: "user", text: label }]);
    setCharacterState("thinking");
    const requestId = ++requestSequence.current;
    try {
      const summary = await load();
      if (requestId !== requestSequence.current) return;
      setCharacterState(isDemoMode() ? "talking" : "idle");
      setMessages((prev) => [...prev, { role: "arogya", ...summary }]);
    } catch (err: any) {
      if (requestId !== requestSequence.current) return;
      setCharacterState("error");
      setMessages((prev) => [...prev, { role: "arogya", text: displayAssistantError(err?.data?.error, failure), error: true }]);
    }
  };

  const handleMyEntries = () => showRecordSummary("My entries", "Mochi couldn't load your entries.", async () => {
    if (!studentProfileId || !config) throw new Error("Your record is not ready yet");
    const logs = await apiGet<Record<string, unknown>>(`/api/students/${studentProfileId}/logs`);
    const features = config.enabledFeatures ?? {};
    if (features.psychiatryWorkspace === true) {
      // The Psychiatry Logbook's own entries plus short cases; "recorded" counts as verified there.
      const entries = await apiGet<Array<{ status?: string; own?: boolean }>>("/api/psychiatry/entries");
      const caseLogs = logs?.caseLogs;
      if (!Array.isArray(entries) || !Array.isArray(caseLogs)) throw new Error("Invalid logbook response");
      const statuses = [
        ...entries.filter((entry) => entry.own !== false).map((entry) => entry.status === "recorded" ? "verified" : entry.status),
        ...(caseLogs as Array<{ status?: string; category?: string | null; customFields?: Record<string, string> | null }>)
          .filter(isPsychiatryShortCase).map((entry) => entry.status),
      ];
      return {
        heading: "Entries in your Logbook:",
        links: ([["verified", "Verified"], ["pending", "Pending verification"], ["rejected", "Returned"]] as const).map(([status, name]) => ({
          id: status,
          text: `${name}: ${statuses.filter((value) => value === status).length}`,
          href: `/logbook?status=${status}`,
        })),
      };
    }
    // The same entry types the Logbook page lists.
    const keys = [
      ...(features.hideCaseLogs ? [] : ["caseLogs"]),
      ...(features.hideProcedureLogs ? [] : ["procedureLogs"]),
      "clinicalWorkLogs", "academicLogs", "conferenceLogs",
    ];
    const rows = keys.flatMap((key) => {
      const list = logs?.[key];
      if (!Array.isArray(list)) throw new Error("Invalid logbook response");
      return list as Array<{ status?: string }>;
    });
    return {
      heading: "Entries in your Logbook:",
      links: ([["verified", "Verified"], ["pending", "Pending"], ["rejected", "Returned for revision"]] as const).map(([status, name]) => ({
        id: status,
        text: `${name}: ${rows.filter((row) => row.status === status).length}`,
        href: `/logbook?status=${status}`,
      })),
    };
  });

  const handleMyGaps = () => showRecordSummary("My gaps", "Mochi couldn't load your progress targets.", async () => {
    const data = await apiGet<{ gaps?: Array<{ label: string; verified: number; target: number }> }>("/api/arogya/progress-gaps");
    if (!Array.isArray(data?.gaps)) throw new Error("Invalid progress response");
    return {
      heading: "Verified entries below your department's targets:",
      emptyText: "No gaps against your department's configured targets.",
      links: data.gaps.map((gap, index) => ({
        id: `gap-${index}`,
        text: `${gap.label}: ${gap.verified} of ${gap.target} verified`,
        href: "/progress",
      })),
    };
  });

  const handleAsk = async (e: React.FormEvent | Event, overrideQuestion?: string) => {
    e.preventDefault();
    const q = overrideQuestion ?? question;
    if (!q.trim() || characterState === "thinking") return;
    dictation.abortCapture();
    
    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setCharacterState("thinking");
    const requestId = ++requestSequence.current;
    const requestActorKey = actorKey;

    try {
      if (!assistantContext) throw new Error(contextError || "Mochi is still loading its settings.");
      let data: any;
      if (assistantContext.mode === "v2") {
        const prior: Array<{ question: string; reply: string }> = [];
        for (let i = 0; i < messages.length - 1; i++) {
          const current = messages[i];
          const following = messages[i + 1];
          const reply = following?.answer?.reply ?? following?.text;
          if (current.role === "user" && typeof current.text === "string" && following?.role === "arogya" && typeof reply === "string") {
            prior.push({ question: current.text, reply });
          }
        }
        const selectedStudentId = role === "Student" ? studentProfileId : Number(selectedContext.studentId ?? selectedResidentId) || undefined;
        data = await apiPost<ArogyaAnswer>("/api/arogya/ask", {
          question: q,
          history: prior.slice(-6),
          context: {
            ...(workflowId ? { workflowId } : {}),
            ...(selectedStudentId ? { studentId: selectedStudentId } : {}),
            ...(selectedContext.log ? { log: selectedContext.log } : {}),
            ...(selectedContext.appraisalPeriod ? { appraisalPeriod: selectedContext.appraisalPeriod } : {}),
            ...(selectedContext.validationCodes ? { validationCodes: selectedContext.validationCodes } : {}),
          },
        });
        if (typeof data.reply !== "string" || !Array.isArray(data.steps) || !Array.isArray(data.sources) || !Array.isArray(data.facts) || !Array.isArray(data.actions)) throw new Error("Invalid Mochi response");
      } else {
        data = await apiPost("/api/arogya/ask", { question: q });
        if (typeof data.reply !== "string") throw new Error("Invalid shape");
      }
      if (requestId !== requestSequence.current || requestActorKey !== actorKey) return;
      setCharacterState("talking");
      setMessages((prev) => [...prev, assistantContext.mode === "v2" ? { role: "arogya", answer: data } : { role: "arogya", text: data.reply }]);
      setQuestion("");
    } catch (err: any) {
      if (requestId !== requestSequence.current || requestActorKey !== actorKey) return;
      setCharacterState("error");
      setMessages((prev) => [...prev, { role: "arogya", text: displayAssistantError(err?.data?.error, "Mochi couldn't answer right now."), error: true }]);
    }
  };

  const handleProgressCoach = async () => {
    if (characterState === "thinking") return;
    if (assistantContext?.mode === "v2") {
      handleAskRef.current(new Event("submit"), targetsHidden ? "Tell me my progress" : "How is my progress against the configured targets?");
      return;
    }
    
    setMessages((prev) => [...prev, { role: "user", text: "My progress coach" }]);
    setCharacterState("thinking");

    try {
      const data = await apiPost("/api/arogya/progress-coach", {});
      if (!Array.isArray(data.tips)) throw new Error("Invalid shape");
      
      setCharacterState("talking");
      setMessages((prev) => [...prev, { role: "arogya", tips: data.tips }]);
    } catch (err: any) {
      setCharacterState("error");
      setMessages((prev) => [...prev, { role: "arogya", text: displayAssistantError(err?.data?.error, "Mochi couldn't answer right now."), error: true }]);
    }
  };

  const handleDepartmentReport = async (type: "report" | "falling_behind") => {
    if (characterState === "thinking") return;
    if (assistantContext?.mode === "v2") {
      handleAskRef.current(new Event("submit"), type === "report"
        ? "Summarize my department's approved residents and pending review queue."
        : "Which approved residents are currently classified below their configured progress targets?");
      return;
    }
    
    setMessages((prev) => [...prev, { role: "user", text: type === "report" ? "Department report" : "Who's falling behind?" }]);
    setCharacterState("thinking");

    try {
      const data = await apiPost("/api/arogya/department-report", { type });
      if (typeof data.reply !== "string") throw new Error("Invalid shape");
      
      setCharacterState("talking");
      setMessages((prev) => [...prev, { role: "arogya", text: data.reply }]);
    } catch (err: any) {
      setCharacterState("error");
      setMessages((prev) => [...prev, { role: "arogya", text: displayAssistantError(err?.data?.error, "Mochi couldn't answer right now."), error: true }]);
    }
  };

  const handleAskRef = React.useRef(handleAsk);
  handleAskRef.current = handleAsk;

  const pendingPromptRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const handleOpenWithPrompt = (event: Event) => {
      const detail = (event as CustomEvent<{ prompt?: string }>).detail;
      if (detail?.prompt) {
        if (assistantContext) {
          handleAskRef.current(new Event("submit"), detail.prompt);
        } else {
          pendingPromptRef.current = detail.prompt;
        }
      }
    };
    window.addEventListener(AROGYA_OPEN_EVENT, handleOpenWithPrompt);
    return () => window.removeEventListener(AROGYA_OPEN_EVENT, handleOpenWithPrompt);
  }, [assistantContext]);

  React.useEffect(() => {
    if (assistantContext && pendingPromptRef.current) {
      const prompt = pendingPromptRef.current;
      pendingPromptRef.current = null;
      handleAskRef.current(new Event("submit"), prompt);
    }
  }, [assistantContext]);

  const promptItems: Array<{ label: string; icon: React.ReactNode; art?: string; onClick: () => void | Promise<void>; dataTour?: string }> = role === "Student" ? [
    { label: "My entries", icon: <BookOpen aria-hidden="true" />, art: "icon-case", onClick: handleMyEntries },
    ...(!targetsHidden ? [{ label: "My gaps", icon: <ChartNoAxesColumnIncreasing aria-hidden="true" />, art: "icon-procedure", onClick: handleMyGaps }] : []),
    { label: targetsHidden ? "My progress" : "My progress coach", icon: <ClipboardCheck aria-hidden="true" />, art: "icon-academic", onClick: handleProgressCoach, dataTour: "arogya-coach" },
    { label: "What's due?", icon: <CircleHelp aria-hidden="true" />, art: "icon-posting", onClick: handleWhatsDue, dataTour: "arogya-due" },
  ] : role === "Faculty" ? [
    { label: "My pending reviews", icon: <ClipboardCheck className="h-5 w-5" aria-hidden="true" />, onClick: handlePendingReviews },
  ] : [
    { label: "Department report", icon: <BookOpen className="h-5 w-5" aria-hidden="true" />, onClick: () => handleDepartmentReport("report"), dataTour: "arogya-report" },
    { label: "Who's falling behind?", icon: <ChartNoAxesColumnIncreasing className="h-5 w-5" aria-hidden="true" />, onClick: () => handleDepartmentReport("falling_behind"), dataTour: "arogya-falling-behind" },
  ];
  const firstName = currentUser?.name?.trim().split(/\s+/)[0];
  const hasMessages = messages.length > 0;
  // One conversation surface, shared by the bubble popover and the student page.
  const conversation = (
      <>
        {isPhonePage && hasMessages && (
          <header className="fp-mochi-heading fp-card">
            <span className="fp-mochi-avatar">
              <FreshMochiArt asset="mochi-peep" fallback={<img src={`${import.meta.env.BASE_URL}mochi/risen.png`} alt="" />} />
            </span>
            <h1 className="fp-section-title">Mochi</h1>
          </header>
        )}
        <header className={`flex shrink-0 items-center justify-between border-b border-line-soft bg-white px-4 py-3 ${isPhonePage ? "max-md:hidden" : ""}`}>
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-2xl border border-line-soft">
              <img src={`${import.meta.env.BASE_URL}gothos-logo.png`} alt="Gothos Labs" width={66} height={57} className="absolute -top-1 left-1/2 h-auto w-[66px] max-w-none -translate-x-1/2" />
            </div>
            <div className="min-w-0">
              <h2 id="arogya-panel-heading" className="font-display text-base font-bold leading-tight text-forest">Mochi</h2>
              <p className="mt-0.5 text-xs font-medium text-helper">Your assistant</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) => {
                dictation.abortCapture();
                openSupportWidget({ trigger: event.currentTarget });
              }}
              aria-label="Inform the devs"
              className={`h-9 rounded-full border-line-soft bg-white px-3 text-xs font-semibold text-forest hover:bg-mist ${compact ? "max-md:w-9 max-md:px-0" : ""}`}
            >
              <HelpCircle className={`h-3.5 w-3.5 ${compact ? "md:mr-1.5" : isPage ? "mr-1.5" : "md:mr-1.5"}`} aria-hidden="true" />
              <span className={compact || !isPage ? "max-md:sr-only" : undefined}>Inform the devs</span>
            </Button>
            {compact && messages.length > 0 && <Button type="button" variant="outline" size="sm" onClick={clearConversation}
              className="h-9 rounded-full border-line-soft bg-white px-3 text-xs font-semibold text-soft-ink hover:bg-mist md:hidden">Clear</Button>}
            {!isPage && <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Close Mochi assistant"
              onClick={() => onOpenChange(false)}
              className="h-11 w-11 shrink-0 rounded-full text-helper hover:bg-card hover:text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>}
          </div>
          <p id="arogya-panel-description" className="sr-only">Mochi assistant panel with role-specific suggestions and a prompt box.</p>
        </header>

        <div ref={messageListRef} className={`flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 ${isPage && isMobile ? "mochi-page-content max-md:overflow-visible max-md:px-5 max-md:py-5" : ""}`}>
          {contextError && <p role="alert" className="rounded-lg border border-status-border bg-status p-2 text-xs text-status-foreground">{contextError}</p>}
          {maintenanceNotice && (
            <section aria-label="ELogbook service notice" className="shrink-0 rounded-xl border border-line-soft border-l-4 border-l-forest bg-card p-3 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wide text-forest">ELogbook service notice</p>
              <h3 className="mt-1 text-sm font-semibold text-ink">{maintenanceNotice.title}</h3>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">{maintenanceNotice.message}</p>
            </section>
          )}

          {isPhonePage && !hasMessages && (
            <div className="fp-mochi-welcome">
              <div className="fp-mochi-scene">
                <MochiAnimation clip="wave" still={`${import.meta.env.BASE_URL}fresh/mochi-wave.png`} fallback={`${import.meta.env.BASE_URL}mochi/wave.png`} play={true} />
              </div>
              <h1 className="fp-greeting">Hi{firstName ? ` ${firstName}` : ""}! What are we checking or logging today?</h1>
            </div>
          )}
          <section aria-label="Sample prompts" className={`shrink-0 ${isPage && isMobile ? "max-md:hidden" : ""}`}>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-helper">Try a prompt</p>
            <div className="flex flex-wrap gap-2">
              {role === "Student" && (
                <>
                <Button type="button" variant="outline" size="sm" className={`min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist ${isPage ? "max-md:bg-sage" : ""}`} onClick={handleMyEntries}>
                    My entries
                  </Button>
                  {!targetsHidden && <Button type="button" variant="outline" size="sm" className={`min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist ${isPage ? "max-md:bg-sage" : ""}`} onClick={handleMyGaps}>
                    My gaps
                  </Button>}
                  <Button type="button" variant="outline" size="sm" data-tour="arogya-coach" className={`min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist ${isPage ? "max-md:bg-sage" : ""}`} onClick={handleProgressCoach}>
                    {targetsHidden ? "My progress" : "My progress coach"}
                  </Button>
                <Button type="button" variant="outline" size="sm" data-tour="arogya-due" className={`min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist ${isPage ? "max-md:bg-sage" : ""}`} onClick={handleWhatsDue}>
                    What's due?
                  </Button>
                </>
              )}
              {role === "Faculty" && (
                <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist" onClick={handlePendingReviews}>
                  My pending reviews
                </Button>
              )}
              {role === "HOD" && (
                <>
                  <Button type="button" variant="outline" size="sm" data-tour="arogya-report" className="min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist" onClick={() => handleDepartmentReport("report")}>
                    Department report
                  </Button>
                  <Button type="button" variant="outline" size="sm" data-tour="arogya-falling-behind" className="min-h-11 rounded-full bg-card px-3 text-xs text-forest shadow-sm hover:bg-mist" onClick={() => handleDepartmentReport("falling_behind")}>
                    Who's falling behind?
                  </Button>
                </>
              )}
            </div>
            {assistantContext?.mode === "v2" && role !== "Student" && <div className="mt-2 space-y-1">
              <label htmlFor="arogya-resident-context" className="text-xs font-medium text-soft-ink">Resident for record checks</label>
              <select id="arogya-resident-context" value={selectedResidentId} onChange={(event) => {
                const value = event.target.value;
                requestSequence.current++;
                setCharacterState("idle");
                setSelectedResidentId(value);
                setSelectedContext((current) => ({ ...current, studentId: value ? Number(value) : undefined }));
              }} className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">Select a resident to check a record</option>
                {residentOptions.map((student) => <option key={student.id} value={student.id}>{student.name}{student.registrationNumber ? ` · ${student.registrationNumber}` : ""}</option>)}
              </select>
              {residentsError && <p role="status" className="text-[11px] text-helper">{residentsError}</p>}
            </div>}
          </section>

          {isPhonePage && !hasMessages && (
            <section className={`fp-mochi-prompts ${compact ? "grid-flow-col grid-cols-none auto-cols-[minmax(8rem,1fr)] overflow-x-auto" : ""}`} aria-label="Suggested prompts">
              {promptItems.map((prompt) => (
                <button key={prompt.label} type="button" data-tour={prompt.dataTour} onClick={prompt.onClick} className="fp-mochi-prompt fp-tile">
                  <span className="fp-mochi-prompt-art">
                    {prompt.art ? <FreshMochiArt asset={prompt.art} fallback={prompt.icon} /> : prompt.icon}
                  </span>
                  {prompt.label}
                </button>
              ))}
            </section>
          )}

          <div role="log" aria-label="Mochi conversation" aria-live="polite" data-tour="arogya-messages" className="flex min-h-0 flex-1 flex-col gap-3">
            {messages.length === 0 ? (
              <div className={`my-auto flex min-h-32 flex-col items-center justify-center rounded-2xl px-5 py-5 text-center ${compact ? "max-md:border-0 max-md:bg-transparent md:border md:border-card-edge md:bg-card md:shadow-sm" : "border border-card-edge bg-card shadow-sm"} ${isPhonePage ? "max-md:hidden" : ""}`}>
                <ArogyaCharacter state={characterState} size={54} />
                <p className="mt-2 text-sm font-semibold text-ink">What can I help with?</p>
                <p className="mt-1 max-w-[18rem] text-xs leading-relaxed text-helper">Choose a sample prompt above or write your own below.</p>
              </div>
            ) : messages.map((msg, idx) => (
              <div key={idx} data-mochi-role={msg.role} className={`flex gap-2.5 ${msg.role === "user" ? "flex-row-reverse" : ""}`}>
                {msg.role === "arogya" && (
                  isPage && isMobile ? <div className="mt-1 h-8 w-8 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-line-soft">
                    <MochiAnimation
                      clip="thinking"
                      still={`${import.meta.env.BASE_URL}mochi/risen.png`}
                      fallback={`${import.meta.env.BASE_URL}mochi/risen.png`}
                      play={idx === messages.length - 1 && characterState === "thinking"}
                      loop
                      className="h-full w-full"
                    />
                  </div> : <div className="mt-1 shrink-0">
                    <ArogyaCharacter state={idx === messages.length - 1 ? characterState : "idle"} size={28} />
                  </div>
                )}
                <div className={`max-w-[88%] rounded-2xl border px-3.5 py-3 text-sm shadow-sm ${msg.role === "user" ? `rounded-tr-md border-forest ${isPage ? "max-md:bg-deep max-md:text-white! max-md:[&_*]:text-white!" : "bg-forest"} text-right text-white` : `rounded-tl-md border-line-soft ${isPage ? "max-md:bg-sage" : "bg-mist"} text-left text-ink`} ${isPage && isMobile ? (msg.role === "user" ? "mochi-page-user-bubble" : "mochi-page-assistant-bubble") : ""}`}>
                  {msg.answer ? (
                    <AssistantAnswer answer={msg.answer} edit={editHandlers}
                      question={idx > 0 && messages[idx - 1].role === "user" ? messages[idx - 1].text ?? "" : ""}
                      onNavigate={(href) => { onNavigate(href); onOpenChange(false); }} />
                  ) : msg.links !== undefined ? (
                    <div className="flex flex-col gap-2">
                      <p className="mb-1 font-semibold text-forest">{msg.heading}</p>
                      {/* Empty state wording MUST be exactly "No new notifications right now." — bell fetch errors are silent */}
                      {msg.links.length === 0 ? (
                        <p className="text-helper">{msg.emptyText ?? "No new notifications right now."}</p>
                      ) : (
                        msg.links.map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() => { onNavigate(item.href); onOpenChange(false); }}
                            className="w-full rounded-lg border border-line-soft bg-mist p-2 text-left text-xs font-medium transition-colors hover:bg-mist focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {item.text}
                          </button>
                        ))
                      )}
                    </div>
                  ) : msg.tips ? (
                    <>
                      <ol className="list-decimal space-y-2 pl-4">
                        {msg.tips.map((tip, i) => (
                          <li key={i}>
                            {isDemoMode() ? (
                              <DemoTypedText text={tip} onDone={i === msg.tips!.length - 1 && idx === messages.length - 1 ? handleRevealDone : undefined} />
                            ) : tip}
                          </li>
                        ))}
                      </ol>
                       {isDemoMode() && <p className="mt-2 text-[10px] text-helper font-medium">{isPhonePage ? "Sample Mochi output" : "Sample AI output"}</p>}
                    </>
                  ) : (
                    <>
                      <p className={`whitespace-pre-wrap font-medium ${msg.error ? "text-status-foreground" : "text-ink"}`}>
                        {isDemoMode() && !msg.error && msg.role === "arogya" && msg.text ? (
                          <DemoTypedText text={msg.text} onDone={idx === messages.length - 1 ? handleRevealDone : undefined} />
                        ) : msg.text}
                      </p>
                       {isDemoMode() && !msg.error && msg.role === "arogya" && <p className="mt-2 text-[10px] text-helper font-medium">{isPhonePage ? "Sample Mochi output" : "Sample AI output"}</p>}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <footer ref={isPhonePage ? composerRef : undefined} className={`shrink-0 border-t border-line-soft bg-white px-4 pb-3 ${compact ? "pt-2.5 md:pt-3.5" : "pt-3.5"} ${isPhonePage ? "mochi-page-composer" : ""}`}>
          {isPage && isMobile && messages.length > 0 && <div aria-label="Sample prompts" className="mochi-prompt-chips mb-3 flex gap-2 overflow-x-auto pb-1">
            {promptItems.map((prompt) => <Button key={prompt.label} type="button" variant="outline" data-tour={prompt.dataTour} onClick={prompt.onClick} className="fp-chip shrink-0 rounded-full border-line-soft bg-white px-3 text-xs font-semibold text-forest">{prompt.label}</Button>)}
          </div>}
          {messages.length > 0 && <div className={`mb-2 flex justify-end ${compact && !isPhonePage ? "max-md:hidden" : ""}`}><button type="button" onClick={clearConversation} className="text-xs font-medium text-helper underline decoration-input underline-offset-2 hover:text-ink">{compact && isPhonePage ? "Clear" : "Clear conversation"}</button></div>}
          <form
            onSubmit={(e) => {
              if (dictation.isListening) {
                e.preventDefault();
                dictation.stop();
                return;
              }
              void handleAsk(e);
            }}
            className={`flex flex-col gap-1.5 ${isPage && isMobile ? "mochi-composer-form" : ""}`}
          >
            <label htmlFor="arogya-ask-input" className={`text-xs font-semibold text-ink ${isPage && isMobile ? "sr-only" : ""}`}>Ask Mochi</label>
            <div className={isPage && isMobile ? "mochi-composer-row" : "contents"}>
            <div className={`relative ${isPage && isMobile ? "mochi-input-shell" : ""}`}>
              <Input
                id="arogya-ask-input"
                data-tour="arogya-input"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                disabled={characterState === "thinking" || assistantContext === null}
                placeholder={isPhonePage ? "Ask Mochi…" : "Write a prompt..."}
                className={`h-12 rounded-2xl border-input bg-mist pr-24 text-sm focus-visible:ring-ring ${isPage ? "max-md:rounded-full" : ""}`}
              />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={
                  dictation.isListening
                    ? "Stop voice input"
                    : dictation.isSupported
                      ? "Start voice input"
                      : "Voice input unavailable"
                }
                aria-pressed={dictation.isListening}
                disabled={
                  characterState === "thinking" ||
                  assistantContext === null ||
                  !dictation.isSupported ||
                  dictation.isInstalling ||
                  dictation.status === "checking"
                }
                onClick={dictation.toggleListening}
                className={`absolute right-12 top-0.5 h-11 w-11 rounded-lg transition-colors ${isPage ? "max-md:rounded-full" : ""} ${
                  dictation.isListening
                    ? "bg-forest text-white hover:bg-deep"
                    : "text-forest hover:bg-white/80 disabled:text-helper"
                }`}
              >
                {dictation.isSupported ? (
                  <Mic className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
              {(!isPage || !isMobile) && <Button
                type="submit"
                aria-label="Send prompt to Mochi"
                disabled={characterState === "thinking" || !question.trim() || assistantContext === null || dictation.isListening}
                size="icon"
                className={`absolute right-0.5 top-0.5 h-11 w-11 rounded-lg bg-deep text-white shadow-sm hover:bg-deep ${isPage ? "max-md:rounded-full" : ""}`}
              >
                <SendHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>}
            </div>
            {isPage && isMobile && <Button
              type="submit"
              aria-label="Send prompt to Mochi"
              disabled={characterState === "thinking" || !question.trim() || assistantContext === null || dictation.isListening}
              size="icon"
              className="mochi-mobile-send fp-btn h-12 w-12 shrink-0"
            >
              <SendHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>}
            </div>
            {(dictation.announcement || dictation.canInstall) && (
              <div data-dictation-error={["error", "denied", "unsupported"].includes(dictation.status) ? "true" : "false"} className={`flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-helper ${isPage && isMobile ? "mochi-voice-notice" : ""}`} role="status" aria-live="polite">
                <span>{dictation.announcement}</span>
                {dictation.canInstall && (
                  <button
                    type="button"
                    onClick={() => void dictation.installPack()}
                    className="font-semibold text-forest underline underline-offset-2 hover:text-deep"
                  >
                    Download voice pack
                  </button>
                )}
              </div>
            )}
            <p className={`mt-1 text-center text-xs text-helper ${isPage && isMobile ? "mochi-powered-note" : ""} ${compact ? "max-md:hidden" : ""}`}>Powered by Gothos Labs</p>
          </form>
        </footer>
      </>
  );

  if (isPage) {
    // Hidden, not unmounted, when closed: the hooks above keep the conversation and receive prompt shortcuts.
    if (!open) return null;
    return (
      <section
        ref={pageRef}
        aria-label={isPhonePage ? "Mochi" : undefined}
        aria-labelledby={isPhonePage ? undefined : "arogya-panel-heading"}
        aria-describedby="arogya-panel-description"
        data-tour="arogya-panel"
        data-demo-assistant-state={characterState}
        className={`print:hidden flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[1.5rem] border border-line-soft bg-white text-ink md:mx-auto md:max-w-3xl ${isPhonePage ? "fp-mochi max-md:overflow-visible max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none" : ""}`}
      >
        {conversation}
      </section>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-tour="arogya-launcher"
          aria-label={open ? "Close Mochi assistant" : "Open Mochi assistant"}
          className={`print:hidden fixed bottom-[calc(76px+env(safe-area-inset-bottom))] right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full border-[3px] border-forest bg-white shadow-[0_12px_24px_color-mix(in_srgb,var(--gothos-forest)_12%,transparent)] transition-[opacity,transform,background-color] duration-200 hover:bg-mist focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:bottom-6 md:right-6 ${isMobile && launcherHidden && !open ? "translate-y-20 opacity-0 pointer-events-none" : "translate-y-0 opacity-100"}`}
        >
          <ArogyaCharacter state={characterState} size={44} closeUp />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        avoidCollisions={false}
        sideOffset={-56}
        collisionPadding={12}
        aria-labelledby="arogya-panel-heading"
        aria-describedby="arogya-panel-description"
        data-tour="arogya-panel"
        data-demo-assistant-state={characterState}
        onCloseAutoFocus={(event) => {
          const shortcut = document.querySelector<HTMLButtonElement>("[data-dashboard-mochi]");
          if (shortcut?.getClientRects().length) {
            event.preventDefault();
            shortcut.focus();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-support-dialog="true"][data-state="open"]')) {
            event.preventDefault();
          }
        }}
        onPointerDownOutside={(event) => {
          if (document.querySelector('[data-support-dialog="true"][data-state="open"]')) {
            event.preventDefault();
          }
        }}
        onFocusOutside={(event) => {
          if (document.querySelector('[data-support-dialog="true"][data-state="open"]')) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          if (document.querySelector('[data-support-dialog="true"][data-state="open"]')) {
            event.preventDefault();
          }
        }}
        className="arogya-chat-surface z-[45] flex h-[min(68dvh,38rem)] min-h-0 w-[min(26rem,calc(100vw-1.5rem),var(--radix-popover-content-available-width,100vw))] max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden rounded-[1.5rem] border border-line-soft bg-white p-0 text-ink shadow-[0_24px_70px_color-mix(in_srgb,var(--gothos-forest)_22%,transparent)]"
      >
        <style>{`
          @keyframes arogya-expand {
            from { clip-path: inset(calc(100% - 56px) 0 0 calc(100% - 56px) round 28px); }
            to { clip-path: inset(0 round 24px); }
          }

          .arogya-chat-surface[data-state="open"] {
            animation: arogya-expand 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
          }

          .arogya-chat-surface[data-state="closed"] {
            animation: arogya-expand 220ms ease-in reverse both;
          }

          @media (prefers-reduced-motion: reduce) {
            .arogya-chat-surface[data-state] { animation: none; }
          }
        `}</style>
        {conversation}
      </PopoverContent>
    </Popover>
  );
}
