import React from "react";
import {
  Mic,
  Square,
  Loader2,
  RotateCcw,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  X,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiPostAudio, ApiError } from "@/lib/apiClient";
import type { VoiceLogExtractResponse, VoiceLogType } from "@workspace/api-zod";

export interface VoiceLogRecorderProps {
  studentId: number | string | null | undefined;
  logType: VoiceLogType;
  disabled?: boolean;
  /** `earlierDraft` holds the text values Mochi returned before in this same form. */
  onExtracted: (result: VoiceLogExtractResponse, earlierDraft: Readonly<Record<string, string>>) => void;
  skippedEditedCount?: number;
  onOverwriteEdited?: () => void;
  missingRequiredLabels?: string[];
  resetKey?: number | string;
  freshForm?: boolean;
}

type RecorderState = "idle" | "recording" | "processing" | "success" | "error";

const MAX_RECORDING_SECONDS = 120;
const MIN_AUDIO_BYTES = 128;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const DEFAULT_AUDIO_LEVELS = [20, 25, 20, 25, 20];

function getSupportedMimeType(): string | undefined {
  if (
    typeof window === "undefined" ||
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return undefined;
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore candidate checks that throw in older browsers
    }
  }
  return undefined;
}

/**
 * Negotiate a supported MediaRecorder format and fall back to the browser
 * default constructor when explicit MIME selection fails.
 */
function createRecorderForStream(stream: MediaStream): {
  recorder: MediaRecorder;
  acceptedMimeType: string | undefined;
} {
  const candidateMimeType = getSupportedMimeType();
  if (candidateMimeType) {
    try {
      return {
        recorder: new MediaRecorder(stream, { mimeType: candidateMimeType }),
        acceptedMimeType: candidateMimeType,
      };
    } catch {
      // Browser rejected explicit MIME selection; fall back to browser default
    }
  }
  return {
    recorder: new MediaRecorder(stream),
    acceptedMimeType: undefined,
  };
}

/**
 * Prefer the recorder's actual MIME type, then the first typed nonempty chunk,
 * then the accepted candidate; leave unknown types untyped for generic upload.
 */
function buildRecordedBlob(
  recorder: MediaRecorder,
  chunks: Blob[],
  acceptedMimeType: string | undefined
): Blob {
  const recorderMime = typeof recorder.mimeType === "string" ? recorder.mimeType.trim() : "";
  const firstTypedChunk = chunks.find(
    (chunk) => chunk.size > 0 && typeof chunk.type === "string" && chunk.type.trim().length > 0
  );
  const chunkMime = firstTypedChunk ? firstTypedChunk.type.trim() : "";
  const candidateMime = typeof acceptedMimeType === "string" ? acceptedMimeType.trim() : "";
  const resolvedMimeType = recorderMime || chunkMime || candidateMime;

  return resolvedMimeType ? new Blob(chunks, { type: resolvedMimeType }) : new Blob(chunks);
}

function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore track stop errors during cleanup
    }
  });
}

function detachRecorderHandlers(recorder: MediaRecorder | null | undefined): void {
  if (!recorder) return;
  recorder.ondataavailable = null;
  recorder.onstop = null;
  recorder.onerror = null;
}

function getStartRecordingErrorMessage(err: unknown): string {
  const errName =
    err && typeof err === "object" && "name" in err ? String((err as { name?: unknown }).name) : "";
  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return "Microphone access was denied. Please allow microphone permissions in your browser settings.";
  }
  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return "No microphone detected. Please connect an audio input device.";
  }
  return "Could not start audio recording. Please check your microphone.";
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function VoiceLogRecorder({
  studentId,
  logType,
  disabled = false,
  onExtracted,
  skippedEditedCount = 0,
  onOverwriteEdited,
  missingRequiredLabels = [],
  resetKey,
  freshForm = false,
}: VoiceLogRecorderProps) {
  const [state, setState] = React.useState<RecorderState>("idle");
  const [duration, setDuration] = React.useState(0);
  const [audioLevels, setAudioLevels] = React.useState<number[]>(DEFAULT_AUDIO_LEVELS);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [errorRetryable, setErrorRetryable] = React.useState(false);
  const [cachedBlob, setCachedBlob] = React.useState<Blob | null>(null);
  const [lastResult, setLastResult] = React.useState<VoiceLogExtractResponse | null>(null);
  const [isTranscriptExpanded, setIsTranscriptExpanded] = React.useState(false);

  const isMountedRef = React.useRef(true);
  const stateRef = React.useRef<RecorderState>("idle");
  const attemptIdRef = React.useRef(0);
  const pendingMicAttemptIdRef = React.useRef<number | null>(null);
  const submittingAttemptIdRef = React.useRef<number | null>(null);
  const uploadIdRef = React.useRef(0);
  const mediaStreamRef = React.useRef<MediaStream | null>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const audioContextRef = React.useRef<AudioContext | null>(null);
  const analyserRef = React.useRef<AnalyserNode | null>(null);
  const animationFrameRef = React.useRef<number | null>(null);
  const timerIntervalRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const onExtractedRef = React.useRef(onExtracted);
  const draftedRef = React.useRef<Record<string, string>>({});

  React.useEffect(() => {
    onExtractedRef.current = onExtracted;
  }, [onExtracted]);

  const setRecorderState = React.useCallback((next: RecorderState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // Feature detection
  const isSupported =
    typeof window !== "undefined" &&
    Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function" &&
      typeof MediaRecorder !== "undefined"
    );

  const stopCaptureMonitoring = React.useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    analyserRef.current = null;
    const audioCtx = audioContextRef.current;
    audioContextRef.current = null;
    if (audioCtx && audioCtx.state !== "closed") {
      try {
        Promise.resolve(audioCtx.close()).catch(() => {});
      } catch {
        // Ignore AudioContext close failures
      }
    }
  }, []);

  const releaseMediaResources = React.useCallback(() => {
    stopCaptureMonitoring();

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      detachRecorderHandlers(recorder);
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Ignore stop failures when discarding a recording
        }
      }
    }

    const stream = mediaStreamRef.current;
    mediaStreamRef.current = null;
    stopMediaStream(stream);
  }, [stopCaptureMonitoring]);

  const discardActiveAttempt = React.useCallback(() => {
    attemptIdRef.current += 1;
    uploadIdRef.current += 1;
    pendingMicAttemptIdRef.current = null;
    submittingAttemptIdRef.current = null;

    const abortController = abortControllerRef.current;
    abortControllerRef.current = null;
    if (abortController) {
      abortController.abort();
    }

    releaseMediaResources();
  }, [releaseMediaResources]);

  // Track mount status and invalidate active work at commit before passive effects run
  React.useLayoutEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      discardActiveAttempt();
    };
  }, [discardActiveAttempt]);

  // Reset at commit when resetKey changes; cleanup invalidates prior attempt during mutation phase
  React.useLayoutEffect(() => {
    discardActiveAttempt();
    draftedRef.current = {};
    setRecorderState("idle");
    setDuration(0);
    setAudioLevels(DEFAULT_AUDIO_LEVELS);
    setErrorMessage(null);
    setErrorRetryable(false);
    setCachedBlob(null);
    setLastResult(null);
    setIsTranscriptExpanded(false);
    return () => {
      discardActiveAttempt();
    };
  }, [resetKey, discardActiveAttempt, setRecorderState]);

  const uploadAudio = React.useCallback(
    async (blob: Blob, expectedAttemptId?: number) => {
      if (!isMountedRef.current) {
        return;
      }
      if (expectedAttemptId !== undefined && expectedAttemptId !== attemptIdRef.current) {
        return;
      }
      if (blob.size < MIN_AUDIO_BYTES) {
        setCachedBlob(null);
        setErrorMessage("Recording was too short. Try speaking for a moment longer.");
        setErrorRetryable(false);
        setRecorderState("error");
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        setCachedBlob(null);
        setErrorMessage("Recording exceeded the 10 MB limit. Keep dictations under 2 minutes.");
        setErrorRetryable(false);
        setRecorderState("error");
        return;
      }
      if (!studentId) {
        setCachedBlob(null);
        setErrorMessage("Student session not found. Please refresh and try again.");
        setErrorRetryable(false);
        setRecorderState("error");
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }

      const uploadId = ++uploadIdRef.current;
      const requestAttemptId = attemptIdRef.current;
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      setRecorderState("processing");
      setErrorMessage(null);
      setErrorRetryable(false);

      const isCurrentUpload = () =>
        isMountedRef.current &&
        uploadId === uploadIdRef.current &&
        requestAttemptId === attemptIdRef.current &&
        !abortController.signal.aborted;

      try {
        const result = await apiPostAudio<VoiceLogExtractResponse>(
          `/api/students/${studentId}/voice-log/extract?logType=${encodeURIComponent(logType)}`,
          blob,
          { signal: abortController.signal }
        );
        if (!isCurrentUpload()) {
          return;
        }
        setCachedBlob(null);
        setLastResult(result);
        setRecorderState("success");
        const earlierDraft = draftedRef.current;
        const textFields = Object.entries(result.fields).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "",
        );
        draftedRef.current = { ...earlierDraft, ...Object.fromEntries(textFields) };
        onExtractedRef.current(result, earlierDraft);
      } catch (err: unknown) {
        if (!isCurrentUpload()) {
          return;
        }
        setRecorderState("error");
        if (err instanceof ApiError) {
          if (err.status === 413) {
            setCachedBlob(null);
            setErrorRetryable(false);
            setErrorMessage("Recording exceeded the 10 MB limit. Keep dictations under 2 minutes.");
            return;
          }
          setCachedBlob(blob);
          setErrorRetryable(true);
          if (err.status === 429) {
            setErrorMessage(err.message || "Voice log rate limit reached. Please try again later.");
          } else if (err.status === 502 || err.status === 503) {
            setErrorMessage(err.message || "Voice logging service is currently unavailable.");
          } else {
            setErrorMessage(err.message || "Failed to process audio recording.");
          }
        } else {
          setCachedBlob(blob);
          setErrorRetryable(true);
          const message =
            err &&
            typeof err === "object" &&
            "message" in err &&
            typeof (err as { message?: unknown }).message === "string"
              ? (err as { message: string }).message
              : "";
          setErrorMessage(message || "Network error. Please check your connection and retry.");
        }
      } finally {
        if (abortControllerRef.current === abortController) {
          abortControllerRef.current = null;
        }
      }
    },
    [logType, setRecorderState, studentId]
  );

  const stopAttemptAndSubmit = React.useCallback(
    (targetAttemptId: number) => {
      if (!isMountedRef.current || targetAttemptId !== attemptIdRef.current) {
        return;
      }
      if (submittingAttemptIdRef.current === targetAttemptId) {
        return;
      }

      const recorder = mediaRecorderRef.current;
      if (!recorder) {
        return;
      }

      stopCaptureMonitoring();

      if (recorder.state === "inactive") {
        attemptIdRef.current += 1;
        submittingAttemptIdRef.current = null;
        releaseMediaResources();
        setCachedBlob(null);
        setErrorRetryable(false);
        setErrorMessage("Could not finish recording. Please try again.");
        setRecorderState("error");
        return;
      }

      submittingAttemptIdRef.current = targetAttemptId;
      setRecorderState("processing");

      try {
        recorder.stop();
      } catch {
        if (!isMountedRef.current || targetAttemptId !== attemptIdRef.current) {
          return;
        }
        attemptIdRef.current += 1;
        submittingAttemptIdRef.current = null;
        releaseMediaResources();
        setCachedBlob(null);
        setErrorRetryable(false);
        setErrorMessage("Could not finish recording. Please try again.");
        setRecorderState("error");
      }
    },
    [releaseMediaResources, setRecorderState, stopCaptureMonitoring]
  );

  const stopRecordingAndSubmit = React.useCallback(() => {
    stopAttemptAndSubmit(attemptIdRef.current);
  }, [stopAttemptAndSubmit]);

  const startRecording = async () => {
    if (
      disabled ||
      pendingMicAttemptIdRef.current !== null ||
      stateRef.current === "recording" ||
      stateRef.current === "processing"
    ) {
      return;
    }

    discardActiveAttempt();
    const attemptId = ++attemptIdRef.current;
    pendingMicAttemptIdRef.current = attemptId;

    setErrorMessage(null);
    setErrorRetryable(false);
    setCachedBlob(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (pendingMicAttemptIdRef.current === attemptId) {
        pendingMicAttemptIdRef.current = null;
      }
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        stopMediaStream(stream);
        return;
      }

      mediaStreamRef.current = stream;

      const { recorder, acceptedMimeType } = createRecorderForStream(stream);
      const chunks: Blob[] = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (
          !isMountedRef.current ||
          attemptId !== attemptIdRef.current ||
          mediaRecorderRef.current !== recorder
        ) {
          return;
        }
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      recorder.onerror = () => {
        if (
          !isMountedRef.current ||
          attemptId !== attemptIdRef.current ||
          mediaRecorderRef.current !== recorder
        ) {
          return;
        }

        attemptIdRef.current += 1;
        submittingAttemptIdRef.current = null;
        releaseMediaResources();
        setCachedBlob(null);
        setErrorRetryable(false);
        setErrorMessage("Audio recording ran into a problem. Please try again.");
        setRecorderState("error");
      };

      recorder.onstop = () => {
        if (
          !isMountedRef.current ||
          attemptId !== attemptIdRef.current ||
          mediaRecorderRef.current !== recorder
        ) {
          return;
        }

        const isExplicitSubmission = submittingAttemptIdRef.current === attemptId;
        submittingAttemptIdRef.current = null;

        const recordedBlob = isExplicitSubmission
          ? buildRecordedBlob(recorder, chunks, acceptedMimeType)
          : null;

        detachRecorderHandlers(recorder);
        mediaRecorderRef.current = null;
        stopCaptureMonitoring();
        const streamToStop = mediaStreamRef.current;
        mediaStreamRef.current = null;
        stopMediaStream(streamToStop);

        if (!isExplicitSubmission || !recordedBlob) {
          attemptIdRef.current += 1;
          setCachedBlob(null);
          setErrorRetryable(false);
          setErrorMessage("Recording stopped unexpectedly. Please try again.");
          setRecorderState("error");
          return;
        }

        void uploadAudio(recordedBlob, attemptId);
      };

      recorder.start(250); // collect chunks every 250ms

      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return;
      }

      // Audio analysis for live bars
      try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioContextClass) {
          const audioCtx = new AudioContextClass();
          audioContextRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          analyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateLevels = () => {
            if (
              !isMountedRef.current ||
              attemptId !== attemptIdRef.current ||
              !analyserRef.current
            ) {
              return;
            }
            analyserRef.current.getByteFrequencyData(dataArray);
            const step = Math.floor(dataArray.length / 5) || 1;
            const levels = [0, 1, 2, 3, 4].map((i) => {
              const val = dataArray[i * step] || 0;
              return Math.min(100, Math.max(15, Math.round((val / 255) * 100)));
            });
            setAudioLevels(levels);
            animationFrameRef.current = requestAnimationFrame(updateLevels);
          };
          updateLevels();
        }
      } catch {
        // Fall back to CSS pulse
      }

      setRecorderState("recording");
      setDuration(0);

      let elapsedSeconds = 0;
      timerIntervalRef.current = setInterval(() => {
        if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
          return;
        }
        elapsedSeconds += 1;
        if (elapsedSeconds >= MAX_RECORDING_SECONDS) {
          setDuration(MAX_RECORDING_SECONDS);
          stopAttemptAndSubmit(attemptId);
          return;
        }
        setDuration(elapsedSeconds);
      }, 1000);
    } catch (err: unknown) {
      if (pendingMicAttemptIdRef.current === attemptId) {
        pendingMicAttemptIdRef.current = null;
      }
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return;
      }
      discardActiveAttempt();
      setCachedBlob(null);
      setErrorRetryable(false);
      setErrorMessage(getStartRecordingErrorMessage(err));
      setRecorderState("error");
    }
  };

  const handleCancel = () => {
    discardActiveAttempt();
    setRecorderState("idle");
    setDuration(0);
    setAudioLevels(DEFAULT_AUDIO_LEVELS);
    setErrorMessage(null);
    setErrorRetryable(false);
    setCachedBlob(null);
  };

  const handleRetry = () => {
    if (!cachedBlob || stateRef.current === "processing" || pendingMicAttemptIdRef.current !== null) {
      return;
    }
    void uploadAudio(cachedBlob);
  };

  if (!isSupported) {
    return (
      <div className="rounded-[20px] border border-line-soft bg-sage p-4 mb-4 text-xs text-helper flex items-center gap-3 md:rounded-md md:border-slate-200 md:bg-slate-50 md:p-3">
        <Mic className="h-4 w-4 text-helper shrink-0" />
        <span>Mochi write needs a browser with microphone recording.</span>
      </div>
    );
  }

  return (
    <div data-fp-voice-state={freshForm ? state : undefined} className={`rounded-[20px] border border-line-soft p-4 mb-4 shadow-xs transition-colors md:rounded-lg md:border-slate-200 md:bg-slate-50 md:p-3 md:shadow-none ${state === "recording" ? "bg-deep text-white md:bg-slate-50 md:text-foreground" : "bg-sage"}`}>
      {/* 1. IDLE STATE */}
      {state === "idle" && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <MochiWriteImage freshPose={freshForm ? "clipboard" : undefined} />
            <div>
              <div className="fp-voice-title text-sm font-semibold text-ink md:text-foreground">
                Mochi write
              </div>
              <p className="fp-voice-hint text-xs text-helper">
                Tap to speak and fill fields below
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="default"
            size="icon"
            onClick={startRecording}
            disabled={disabled}
            aria-label="Mochi write: dictate this entry"
            className="h-12 w-12 shrink-0 rounded-full bg-forest text-white hover:bg-deep"
          >
            <Mic className="h-5 w-5" />
          </Button>
        </div>
      )}

      {/* 2. RECORDING STATE */}
      {state === "recording" && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <MochiWriteImage freshPose={freshForm ? "thinking" : undefined} />
            <div className="min-w-0">
              <div className="fp-voice-title text-sm font-semibold text-white md:text-foreground">Mochi write</div>
              <div className="font-mono text-xs font-medium text-white/90 md:text-muted-foreground">
                Listening · {formatTimer(duration)} / 02:00
              </div>
            </div>
            {/* Live Audio Level Bars */}
            <div className="flex items-end gap-1 h-7 px-2 py-1 bg-white/10 rounded-lg" aria-label="Audio level">
              {audioLevels.map((lvl, idx) => (
                <div
                  key={idx}
                  className="w-1.5 bg-mint rounded-full transition-all duration-75 motion-reduce:transition-none"
                  style={{ height: `${lvl}%` }}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={stopRecordingAndSubmit}
              aria-label="Stop and fill form"
              className="flex-1 sm:flex-initial min-h-11 text-sm font-semibold bg-white hover:bg-sage text-deep gap-2 shadow-xs"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Stop</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCancel}
              className="min-h-11 text-sm text-white hover:bg-white/10 hover:text-white"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* 3. PROCESSING STATE */}
      {state === "processing" && (
        <div className="flex items-center justify-between gap-3 py-1">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-forest" />
            <span className="text-xs font-medium text-ink">
              Transcribing and extracting fields...
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleCancel}
            className="h-7 text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </Button>
        </div>
      )}

      {/* 4. SUCCESS / RESULT BANNER */}
      {state === "success" && (
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="h-6 w-6 rounded-full bg-status flex items-center justify-center shrink-0">
                <Check className="h-3.5 w-3.5 text-status-foreground" />
              </div>
              <span className="text-xs font-semibold text-status-foreground">
                Mochi filled these fields
              </span>
            </div>
            <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
              {skippedEditedCount > 0 && onOverwriteEdited && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOverwriteEdited}
                  className="h-7 text-[11px] font-medium border-status-border text-status-foreground hover:bg-status"
                >
                  Apply to {skippedEditedCount} edited field{skippedEditedCount > 1 ? "s" : ""}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={startRecording}
                disabled={disabled}
                className="h-7 text-[11px] text-muted-foreground hover:text-foreground gap-1"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Re-record</span>
              </Button>
            </div>
          </div>

          {/* Warnings callout */}
          {lastResult?.warnings && lastResult.warnings.length > 0 && (
            <div className="rounded-md bg-status border border-status-border p-2.5 text-xs text-status-foreground flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-status-foreground mt-0.5 shrink-0" />
              <div className="space-y-0.5">
                {lastResult.warnings.map((w, idx) => (
                  <div key={idx} className="text-[11px] leading-relaxed">
                    {w}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Missing required callout */}
          {missingRequiredLabels.length > 0 && (
            <div className="text-[11px] text-soft-ink flex items-center gap-1.5 px-0.5">
              <span className="font-medium text-ink">Still needed:</span>
              <span className="truncate">{missingRequiredLabels.join(", ")}</span>
            </div>
          )}

          {/* Collapsible Transcript */}
          {lastResult?.transcript && (
            <div className="pt-1 border-t border-line-soft">
              <button
                type="button"
                onClick={() => setIsTranscriptExpanded((prev) => !prev)}
                className="w-full flex items-center justify-between text-[11px] font-medium text-muted-foreground hover:text-foreground py-1 transition-colors"
              >
                <span>Dictation transcript</span>
                {isTranscriptExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              {isTranscriptExpanded && (
                <div className="mt-1 p-2 bg-white rounded border border-line-soft text-xs text-ink italic max-h-32 overflow-y-auto leading-relaxed">
                  "{lastResult.transcript}"
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 5. ERROR STATE */}
      {state === "error" && (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2 text-xs text-status-foreground">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-status-foreground" />
              <span className="leading-tight">{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={handleCancel}
              className="text-helper hover:text-soft-ink shrink-0"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2 justify-end pt-1">
            {errorRetryable && cachedBlob && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRetry}
                className="h-7 text-xs border-status-border text-status-foreground hover:bg-status"
              >
                Retry
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={startRecording}
              disabled={disabled}
              className="h-7 text-xs text-muted-foreground hover:text-foreground"
            >
              Record again
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function MochiWriteImage({ freshPose }: { freshPose?: "clipboard" | "thinking" }) {
  const [fallback, setFallback] = React.useState(false);
  const base = import.meta.env.BASE_URL;
  return (
    <img
      src={freshPose && !fallback ? `${base}mochi/${freshPose}.png` : `${base}hoot-body.png`}
      alt=""
      className="fp-voice-image h-12 w-12 shrink-0 object-contain"
      onError={freshPose && !fallback ? () => setFallback(true) : undefined}
    />
  );
}
