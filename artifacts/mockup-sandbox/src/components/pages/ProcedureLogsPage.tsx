import { CompletionTargets } from "@/components/CompletionTargets";
import * as React from "react";
import { AlertCircle, CheckCircle2, Clock, PlusCircle, Stethoscope, Loader2, Trash2, Edit3, RotateCcw, Check } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiDelete, apiPatch } from "@/lib/apiClient";
import { createOrQueue, deleteDraft, getDraftPayload } from "@/lib/offline/outbox";
import { openArogya, publishArogyaContext } from "@/lib/arogya-context";
import { MochiFetchError } from "@/components/MochiErrorBoundary";
import { getCurrentUser, isDemoMode } from "@/lib/session";
import { getCurrentLogCreateScope, isLogCreateEligible, useLogCreateIntent } from "@/lib/log-create-navigation";
import { takeRelog } from "@/lib/quick-relog";
import { Badge } from "@/components/ui/badge";
import { statusBadgeClasses } from "@/lib/status-styles";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalTrigger,
} from "@/components/ui/responsive-modal";
import { useIsMobile } from "@/hooks/use-mobile";
import { MobileRecordFilters, useMobileRecordFilters } from "@/components/MobileRecordFilters";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { formatLogbookDate, todayForInput } from "@/lib/logbook-config";
import { useDepartment } from "@/lib/department-context";
import {
  PROCEDURE_SETTINGS,
  PROCEDURE_SEX_OPTIONS,
  isBuiltInProcedureField,
  validateDynamicProcedureLogFields,
  validateProcedureLogFields,
  type ProcedureFieldDefinition,
} from "@/lib/procedure-log-fields";
import { ProcedureClinicalDetails } from "@/components/ProcedureClinicalDetails";
import { VoiceLogRecorder } from "@/components/VoiceLogRecorder";
import { FreshFormSection, FreshFormShell } from "@/components/forms/FreshFormShell";
import { mergeProcedureVoiceFields } from "@/lib/voiceLogMerge";
import type { VoiceLogExtractResponse } from "@workspace/api-zod";
type ProcedureGroup = string;

type ProcedureLog = {
  id: number;
  number: number;
  date: string;
  group: ProcedureGroup;
  patientUhid: string;
  procedureName: string;
  age: string;
  experience: string;
  facultyVerifiedLevel: string | null;
  facultyRemarks: string | null;
  status: "pending" | "verified" | "rejected";
  procedureGroup: string;
  patientAge: string;
  diagnosis?: string;
  sex?: string;
  competencyLevel: string;
};




const FORM_SECTIONS = [
  { id: "procedure-details", label: "Procedure" },
  { id: "procedure-review", label: "Review" },
] as const;

export function ProcedureLogsPage() {
  const isMobile = useIsMobile();
  const { procedures: PROCEDURE_REQUIREMENTS, competencyLevels, config, procedureFields, academicLogbook } = useDepartment();
  const dynamicProcedureFields = Boolean(config?.enabledFeatures?.dynamicProcedureFields);
  const activeProcedureFields: ProcedureFieldDefinition[] = React.useMemo(
    () => (dynamicProcedureFields ? (procedureFields ?? []) : []),
    [dynamicProcedureFields, procedureFields],
  );
  const roleField = dynamicProcedureFields ? activeProcedureFields.find((f) => f.id === "competencyLevel") : undefined;
  const ageField = dynamicProcedureFields ? activeProcedureFields.find((f) => f.id === "patientAge") : undefined;
  const recordDetailsEnabled = dynamicProcedureFields || !!config?.enabledFeatures?.procedureClinicalDetails || PROCEDURE_REQUIREMENTS.some((item) => item.requiredLogFields?.length);
  // A single "Details" textarea (stored in diagnosis) replaces the Diagnosis and Sex inputs.
  const procedureDetailsField = Boolean(config?.enabledFeatures?.procedureDetailsField);
  const hideProcedureProgress = Boolean(config?.enabledFeatures?.hideProcedureProgress);
  const hideProcedureAge = dynamicProcedureFields
    ? !ageField
    : (!recordDetailsEnabled && Boolean(config?.enabledFeatures?.hideProcedureAge));
  const showProcedureExperience = dynamicProcedureFields
    ? Boolean(roleField)
    : (recordDetailsEnabled || Boolean(config?.enabledFeatures?.procedureExperience));
  const PROCEDURE_GROUPS = React.useMemo(() => Object.fromEntries([...new Set(PROCEDURE_REQUIREMENTS.map((p) => p.group))].map((group) => [group, PROCEDURE_REQUIREMENTS.filter((p) => p.group === group).map((p) => p.name)])), [PROCEDURE_REQUIREMENTS]);
  const REQUIRED_PROCEDURE_COUNT = PROCEDURE_REQUIREMENTS.reduce((sum, p) => sum + p.required, 0);
  const groupNames: Record<string, string> = Object.fromEntries(Object.keys(PROCEDURE_GROUPS).map((group) => [group, group]));
  const user = React.useMemo(() => getCurrentUser(), []);
  const hideUhid = !recordDetailsEnabled;
  const isFreeTextProcedures = Boolean(config?.enabledFeatures?.freeTextProcedures);
  const showProcedureGroups = !isFreeTextProcedures || Boolean(config?.enabledFeatures?.freeTextProcedureGroups);
  const catalogLayoutEnabled = config?.enabledFeatures?.suggestLogbookCatalogOptions === true;
  const showCatalogSuggestions = isFreeTextProcedures && catalogLayoutEnabled;
  const hasProcedureTarget = config?.requiredProcedures !== null && config?.requiredProcedures !== undefined;
  const initialGroup = hideUhid ? PROCEDURE_REQUIREMENTS[0]?.group ?? "" : "";
  const [open, setOpen] = React.useState(false);
  const [logs, setLogs] = React.useState<any[]>([]);
  const mobileFilters = useMobileRecordFilters();
  const mobileLogs = mobileFilters.filter(logs, (log) => [log.procedureName, log.date, log.diagnosis, log.patientUhid].join(" "));
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const createInitialForm = React.useCallback(() => ({
    date: todayForInput(),
    group: initialGroup as ProcedureGroup,
    procedureName: "",
    patientUhid: "",
    diagnosis: "",
    sex: "",
    age: "",
    setting: "",
    experience: recordDetailsEnabled || catalogLayoutEnabled ? "" : competencyLevels[0]?.value ?? "",
    supervisorId: "",
    customFields: {} as Record<string, string>,
  }), [initialGroup, recordDetailsEnabled, catalogLayoutEnabled, competencyLevels]);
  const [form, setForm] = React.useState(createInitialForm);
  const selectedProcedure = PROCEDURE_REQUIREMENTS.find((item) => item.name === form.procedureName && item.group === form.group);
  const requiredLogFields = selectedProcedure
    ? (selectedProcedure.requiredLogFields ?? [])
    : (dynamicProcedureFields ? activeProcedureFields.filter((f) => f.isRequired).map((f) => f.id) : []);
  const requires = (field: string) => requiredLogFields.includes(field);
  const [editLogId, setEditLogId] = React.useState<number | null>(null);
  const [draftId, setDraftId] = React.useState<string | null>(null);
  const [editLogRemarks, setEditLogRemarks] = React.useState<string | null>(null);
  const [editLogStatus, setEditLogStatus] = React.useState<string | null>(null);
  const [editingOriginalLog, setEditingOriginalLog] = React.useState<any | null>(null);

  const [manuallyEditedFields, setManuallyEditedFields] = React.useState<Set<string>>(new Set());
  const [aiFilledFields, setAiFilledFields] = React.useState<Set<string>>(new Set());
  const [lastVoiceExtraction, setLastVoiceExtraction] = React.useState<VoiceLogExtractResponse | null>(null);
  const [voiceResetKey, setVoiceResetKey] = React.useState(0);

  const resetVoiceState = React.useCallback(() => {
    setManuallyEditedFields(new Set());
    setAiFilledFields(new Set());
    setLastVoiceExtraction(null);
    setVoiceResetKey((k) => k + 1);
  }, []);

  const resetCreateForm = React.useCallback(() => {
    publishArogyaContext(null);
    setForm(createInitialForm());
    setEditLogId(null);
    setEditLogRemarks(null);
    setEditLogStatus(null);
    setEditingOriginalLog(null);
    setDraftId(null);
    resetVoiceState();
  }, [createInitialForm, resetVoiceState]);

  useLogCreateIntent(["procedure"], () => {
    resetCreateForm();
    const params = new URLSearchParams(window.location.search);
    const pendingDraftId = params.get("draft");
    if (pendingDraftId) {
      params.delete("draft");
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", nextUrl);

      void getDraftPayload<Record<string, any>>(pendingDraftId)
        .then((payload) => {
          if (!payload) {
            toast.error("This entry can no longer be opened");
            return;
          }
          const cleanVal = (value: unknown) => {
            if (typeof value !== "string") return "";
            const trimmed = value.trim();
            return trimmed.toUpperCase() === "N/A" ? "" : trimmed;
          };
          resetVoiceState();
          setForm({
            date: payload.date || todayForInput(),
            group: (payload.procedureGroup && payload.procedureGroup !== "N/A" ? payload.procedureGroup : initialGroup) as ProcedureGroup,
            procedureName: payload.procedureName || "",
            patientUhid: payload.patientUhid === "N/A" ? "" : (payload.patientUhid || ""),
            age: dynamicProcedureFields ? cleanVal(payload.patientAge) : (payload.patientAge || ""),
            diagnosis: payload.diagnosis || "",
            sex: payload.sex || "",
            setting: payload.setting || "",
            experience: dynamicProcedureFields || catalogLayoutEnabled
              ? cleanVal(payload.competencyLevel)
              : (payload.competencyLevel || ""),
            supervisorId: String(payload.supervisorId || ""),
            customFields: payload.customFields && typeof payload.customFields === "object" && !Array.isArray(payload.customFields)
              ? { ...payload.customFields }
              : {},
          });
          setDraftId(pendingDraftId);
          setOpen(true);
        })
        .catch(() => {
          toast.error("This entry can no longer be opened");
        });
      return;
    }
    const relog = takeRelog("procedure", getCurrentLogCreateScope());
    if (relog) setForm({ ...createInitialForm(), ...relog });
    setOpen(true);
  }, {
    targetPath: "/procedures",
    open,
    ready: Boolean(config),
    eligible: isLogCreateEligible({
      action: "procedure",
      targetPath: "/procedures",
      isStudent: user?.role === "student",
      config,
      demoMode: isDemoMode(),
      academicLogbook,
    }),
  });

  const recordManualEdit = React.useCallback((fieldKey: string) => {
    setManuallyEditedFields((prev) => new Set(prev).add(fieldKey));
    setAiFilledFields((prev) => {
      const next = new Set(prev);
      next.delete(fieldKey);
      return next;
    });
  }, []);

  const getDynamicFieldValue = (fieldId: string): string => {
    switch (fieldId) {
      case "patientAge": return form.age;
      case "sex": return form.sex;
      case "patientUhid": return form.patientUhid;
      case "diagnosis": return form.diagnosis;
      case "setting": return form.setting;
      case "competencyLevel": return form.experience;
      default: return form.customFields[fieldId] ?? "";
    }
  };

  const setDynamicFieldValue = (fieldId: string, nextValue: string) => {
    setForm((prev) => {
      switch (fieldId) {
        case "patientAge": return { ...prev, age: nextValue };
        case "sex": return { ...prev, sex: nextValue };
        case "patientUhid": return { ...prev, patientUhid: nextValue };
        case "diagnosis": return { ...prev, diagnosis: nextValue };
        case "setting": return { ...prev, setting: nextValue };
        case "competencyLevel": return { ...prev, experience: nextValue };
        default: return { ...prev, customFields: { ...prev.customFields, [fieldId]: nextValue } };
      }
    });
    const keyMap: Record<string, string> = {
      patientAge: "age",
      sex: "sex",
      patientUhid: "patientUhid",
      diagnosis: "diagnosis",
      setting: "setting",
      competencyLevel: "experience",
    };
    recordManualEdit(keyMap[fieldId] || ("customFields." + fieldId));
  };

  const handleVoiceExtracted = (result: VoiceLogExtractResponse) => {
    setLastVoiceExtraction(result);
    if (result.logType === "procedure" && result.fields) {
      const { nextForm, appliedFields } = mergeProcedureVoiceFields(
        form,
        result.fields,
        manuallyEditedFields,
        false,
        {
          isFreeTextProcedures,
          dynamicProcedureFields,
          procedureGroups: PROCEDURE_GROUPS,
          hideUhid,
        }
      );
      setForm(nextForm);
      setAiFilledFields(new Set(appliedFields));
    }
  };

  const handleOverwriteEdited = () => {
    if (lastVoiceExtraction && lastVoiceExtraction.logType === "procedure" && lastVoiceExtraction.fields) {
      const { nextForm, appliedFields } = mergeProcedureVoiceFields(
        form,
        lastVoiceExtraction.fields,
        manuallyEditedFields,
        true,
        {
          isFreeTextProcedures,
          dynamicProcedureFields,
          procedureGroups: PROCEDURE_GROUPS,
          hideUhid,
        }
      );
      setForm(nextForm);
      setAiFilledFields(new Set(appliedFields));
    }
  };

  const skippedEditedCount = React.useMemo(() => {
    if (!lastVoiceExtraction || lastVoiceExtraction.logType !== "procedure" || !lastVoiceExtraction.fields) {
      return 0;
    }
    const { skippedEditedFields } = mergeProcedureVoiceFields(
      form,
      lastVoiceExtraction.fields,
      manuallyEditedFields,
      false,
      {
        isFreeTextProcedures,
        dynamicProcedureFields,
        procedureGroups: PROCEDURE_GROUPS,
        hideUhid,
      }
    );
    return skippedEditedFields.length;
  }, [lastVoiceExtraction, form, manuallyEditedFields, isFreeTextProcedures, dynamicProcedureFields, PROCEDURE_GROUPS, hideUhid]);

  const procedureFieldLabels = React.useMemo<Record<string, string>>(() => ({
    date: "Date",
    group: "Procedure group",
    procedureName: "Procedure",
    patientUhid: "UHID",
    diagnosis: "Diagnosis / Indication",
    sex: "Sex",
    age: "Age",
    setting: "Setting",
    experience: recordDetailsEnabled ? "Role level" : "Competency level",
  }), [recordDetailsEnabled]);

  const missingRequiredLabels = React.useMemo(() => {
    const list: string[] = [];
    if (lastVoiceExtraction?.missingRequired) {
      for (const key of lastVoiceExtraction.missingRequired) {
        if (procedureFieldLabels[key]) {
          list.push(procedureFieldLabels[key]);
        } else if (dynamicProcedureFields) {
          const customDef = activeProcedureFields.find((f) => f.id === key);
          list.push(customDef?.label || key);
        } else {
          list.push(key);
        }
      }
    }
    if (!form.supervisorId) {
      list.push("Reviewing faculty member");
    }
    return list;
  }, [lastVoiceExtraction, form.supervisorId, procedureFieldLabels, dynamicProcedureFields, activeProcedureFields]);

  const getOriginalDynamicFieldValue = (fieldId: string): string => {
    if (!editingOriginalLog) return "";
    let raw: unknown;
    switch (fieldId) {
      case "patientAge": raw = editingOriginalLog.patientAge ?? editingOriginalLog.age; break;
      case "sex": raw = editingOriginalLog.sex; break;
      case "patientUhid": raw = editingOriginalLog.patientUhid; break;
      case "diagnosis": raw = editingOriginalLog.diagnosis; break;
      case "setting": raw = editingOriginalLog.setting; break;
      case "competencyLevel": raw = editingOriginalLog.competencyLevel; break;
      default: raw = editingOriginalLog.customFields?.[fieldId]; break;
    }
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    return trimmed.toUpperCase() === "N/A" ? "" : trimmed;
  };

  const openLogEditor = (log: any, withRemarks: boolean) => {
    resetVoiceState();
    const cleanVal = (value: unknown) => {
      if (typeof value !== "string") return "";
      const trimmed = value.trim();
      return trimmed.toUpperCase() === "N/A" ? "" : trimmed;
    };
    setEditLogId(log.id);
    setEditLogRemarks(withRemarks ? (log.facultyRemarks || null) : null);
    setEditLogStatus(log.status);
    setEditingOriginalLog(log);
    publishArogyaContext({ log: { type: "procedure", id: Number(log.id) } });
    setForm({
      date: log.date,
      group: log.procedureGroup || "",
      procedureName: log.procedureName || "",
      patientUhid: log.patientUhid === "N/A" ? "" : (log.patientUhid || ""),
      age: dynamicProcedureFields ? cleanVal(log.patientAge || log.age) : (log.patientAge || log.age || ""),
      diagnosis: (log as any).diagnosis || "",
      sex: (log as any).sex || "",
      setting: log.setting || "",
      experience: dynamicProcedureFields || catalogLayoutEnabled ? cleanVal(log.competencyLevel) : (log.competencyLevel || ""),
      supervisorId: String(log.supervisorId || ""),
      customFields: log.customFields && typeof log.customFields === "object" && !Array.isArray(log.customFields)
        ? { ...log.customFields }
        : {},
    });
    setOpen(true);
  };

  React.useEffect(() => {
    if (!recordDetailsEnabled && !catalogLayoutEnabled && competencyLevels.length > 0 && !form.experience) {
      setForm((prev) => ({ ...prev, experience: competencyLevels[0].value }));
    }
  }, [competencyLevels, form.experience, recordDetailsEnabled, catalogLayoutEnabled]);
  const loggedCounts = React.useMemo(
    () => Object.fromEntries(PROCEDURE_REQUIREMENTS.map((requirement) => [
      requirement.name,
      logs.filter((log) => log.procedureName === requirement.name && log.status !== "rejected").length,
    ])),
    [logs, PROCEDURE_REQUIREMENTS],
  );

  const setGroup = (group: ProcedureGroup) => {
    setForm({ ...form, group, ...(isFreeTextProcedures ? {} : { procedureName: "" }) });
    recordManualEdit("group");
    if (!isFreeTextProcedures) {
      recordManualEdit("procedureName");
    }
  };

  const [professors, setProfessors] = React.useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const fetchLogs = React.useCallback(async () => {
    if (!user?.studentProfileId) {
      setError("Not logged in");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const data = await apiGet(`/api/students/${user.studentProfileId}/logs`);
      const sortedLogs = (data.procedureLogs || []).sort((a: any, b: any) => b.id - a.id);
      setLogs(sortedLogs.map((log: any, index: number) => ({ ...log, number: sortedLogs.length - index })));
    } catch (err: any) {
      setError(err.message || "Failed to load procedure logs");
    } finally {
      setLoading(false);
    }
  }, [user?.studentProfileId]);

  async function handleDeleteProcedureLog(logId: number) {
    if (!window.confirm("Delete this log? This cannot be undone.")) return;
    
    try {
      const res = await apiDelete(`/api/students/${user!.studentProfileId}/procedure-logs/${logId}`);
      if (res.error) {
        toast.error("Failed to delete log: " + res.error);
        return;
      }
      setLogs(prev => prev.filter(log => log.id !== logId));
      toast.success("Log deleted successfully");
    } catch (error) {
      toast.error("An error occurred");
    }
  }

  React.useEffect(() => {
    fetchLogs();
    if (user?.departmentId) {
      apiGet(`/api/departments/${user.departmentId}/professors`).then(setProfessors).catch(console.error);
    }
  }, [fetchLogs, user?.departmentId]);

  React.useEffect(() => {
    const onOutboxSent = (event: Event) => {
      const detail = (event as CustomEvent<{ kind?: string }>).detail;
      if (detail?.kind === "procedure") {
        void fetchLogs();
      }
    };
    window.addEventListener("elogbook:outbox-sent", onOutboxSent);
    return () => window.removeEventListener("elogbook:outbox-sent", onOutboxSent);
  }, [fetchLogs]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isFreeTextProcedures && (!form.group || !form.procedureName)) {
      toast.error("Please select a procedure");
      return;
    }
    if (isFreeTextProcedures && showProcedureGroups && !form.group) {
      toast.error("Please select a procedure group");
      return;
    }
    if (!form.supervisorId) {
      toast.error("Please select a reviewing faculty member");
      return;
    }

    setIsSubmitting(true);
    try {
      let createOutcome: "sent" | "queued" | null = null;
      if (dynamicProcedureFields) {
        const activeFieldIds = new Set(activeProcedureFields.map((f) => f.id));
        const customFieldsPayload: Record<string, string | null> = {};
        for (const field of activeProcedureFields) {
          if (isBuiltInProcedureField(field.id)) continue;
          const raw = (form.customFields[field.id] ?? "").trim();
          if (raw) {
            customFieldsPayload[field.id] = raw;
          } else if (editLogId) {
            customFieldsPayload[field.id] = null;
          }
        }
        const validationEntry = {
          patientAge: activeFieldIds.has("patientAge") ? form.age.trim() : "",
          sex: activeFieldIds.has("sex") ? form.sex.trim() : "",
          patientUhid: activeFieldIds.has("patientUhid") ? form.patientUhid.trim() : "",
          diagnosis: activeFieldIds.has("diagnosis") ? form.diagnosis.trim() : "",
          setting: activeFieldIds.has("setting") ? form.setting.trim() : "",
          competencyLevel: activeFieldIds.has("competencyLevel") ? form.experience.trim() : "",
          customFields: customFieldsPayload,
        };
        const dynamicError = validateDynamicProcedureLogFields({
          requiredFields: requiredLogFields,
          fields: activeProcedureFields,
          entry: validationEntry,
          previousEntry: editingOriginalLog ?? undefined,
        });
        if (dynamicError) throw new Error(dynamicError);

        const payload = {
          procedureGroup: !showProcedureGroups ? undefined : form.group,
          procedureName: form.procedureName,
          date: form.date,
          patientUhid: validationEntry.patientUhid || "N/A",
          diagnosis: validationEntry.diagnosis,
          sex: validationEntry.sex,
          patientAge: validationEntry.patientAge || "N/A",
          competencyLevel: validationEntry.competencyLevel || "N/A",
          setting: validationEntry.setting || null,
          customFields: customFieldsPayload,
          supervisorId: form.supervisorId,
        };

        if (editLogId) {
          await apiPatch(`/api/students/${user?.studentProfileId}/procedure-logs/${editLogId}`, payload);
        } else {
          const submitId = draftId ?? crypto.randomUUID();
          const result = await createOrQueue({
            kind: "procedure",
            url: `/api/students/${user?.studentProfileId}/procedure-logs`,
            payload,
            id: submitId,
          });
          createOutcome = result.outcome;
        }
      } else {
        const payload = {
          procedureGroup: !showProcedureGroups ? undefined : form.group,
          procedureName: form.procedureName,
          date: form.date,
          patientUhid: hideUhid ? "N/A" : form.patientUhid.trim() || "N/A",
          diagnosis: form.diagnosis,
          sex: form.sex,
          patientAge: hideProcedureAge ? "N/A" : form.age.trim() || "N/A",
          competencyLevel: showProcedureExperience ? form.experience || "N/A" : "N/A",
          ...(recordDetailsEnabled ? { setting: form.setting || null } : {}),
          supervisorId: form.supervisorId,
        };
        const requiredError = validateProcedureLogFields(requiredLogFields, payload);
        if (requiredError) throw new Error(requiredError);

        if (editLogId) {
          await apiPatch(`/api/students/${user?.studentProfileId}/procedure-logs/${editLogId}`, payload);
        } else {
          const submitId = draftId ?? crypto.randomUUID();
          const result = await createOrQueue({
            kind: "procedure",
            url: `/api/students/${user?.studentProfileId}/procedure-logs`,
            payload,
            id: submitId,
          });
          createOutcome = result.outcome;
        }
      }

      if (createOutcome === "queued") {
        setOpen(false);
        setEditLogId(null);
        setEditLogRemarks(null);
        setEditLogStatus(null);
        setEditingOriginalLog(null);
        setForm(createInitialForm());
        setDraftId(null);
        resetVoiceState();
        toast.success("Saved on this phone. It will send when you're back online.");
        return;
      }

      if (!editLogId && draftId) {
        await deleteDraft(draftId).catch(() => {});
        setDraftId(null);
      }

      await fetchLogs();
      setOpen(false);
      setEditLogId(null);
      setEditLogRemarks(null);
      setEditLogStatus(null);
      setEditingOriginalLog(null);
      setForm(createInitialForm());
      resetVoiceState();
      toast.success(
        editLogStatus === "rejected"
          ? "Procedure resubmitted for faculty review"
          : editLogId
          ? "Procedure updated successfully"
          : "Procedure submitted successfully"
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to submit procedure log");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {error && (
        <MochiFetchError
          title="Unable to load procedure logs"
          message={error}
          onRetry={fetchLogs}
          retrying={loading}
          secondaryAction={{ label: "Ask Mochi about this", onClick: () => openArogya() }}
          scope="procedure-logs"
          className="min-h-0"
        />
      )}
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="page-eyebrow">Procedures seen and performed</p>
          <h2 className="page-title mt-1">Procedure log</h2>
          <p className="mt-2 text-sm text-helper">Procedure exposure, with competency verified only by the reviewing faculty member.</p>
        </div>
        <ResponsiveModal presentation="form" open={open} unsavedKey={JSON.stringify(form)} onOpenChange={(val) => {
          setOpen(val); 
          if (!val) {
            publishArogyaContext(null);
            setForm(createInitialForm());
            setEditLogId(null);
            setEditLogRemarks(null);
            setEditLogStatus(null);
            setEditingOriginalLog(null);
            setDraftId(null);
            resetVoiceState();
          }
        }}>
          <ResponsiveModalTrigger asChild><Button><PlusCircle className="h-4 w-4" /> Log procedure</Button></ResponsiveModalTrigger>
          <ResponsiveModalContent className="fp-form-dialog max-h-[90vh] overflow-y-auto rounded-2xl bg-white sm:max-w-xl">
            <FreshFormShell
              mobile={isMobile}
              title={editLogStatus === "rejected" ? "Resubmit procedure entry" : editLogId ? "Edit procedure entry" : "New procedure entry"}
              description={editLogStatus === "rejected" ? "Review the faculty feedback below, update the entry details, and resubmit for faculty verification." : hideUhid && isFreeTextProcedures ? "Enter the procedure name and record the level of exposure." : "Select the required procedure and record the level of exposure."}
              sections={FORM_SECTIONS}
              onSubmit={submit}
              formClassName="space-y-4"
              voice={
                <VoiceLogRecorder
                  studentId={user?.studentProfileId}
                  logType="procedure"
                  disabled={isSubmitting}
                  onExtracted={handleVoiceExtracted}
                  skippedEditedCount={skippedEditedCount}
                  onOverwriteEdited={handleOverwriteEdited}
                  missingRequiredLabels={missingRequiredLabels}
                  resetKey={voiceResetKey}
                  freshForm={isMobile}
                />
              }
              beforeSections={
                editLogStatus === "rejected" && (
                  <div className="rounded-xl border border-status-border bg-status p-3.5 text-xs text-status-foreground">
                    <div className="flex items-center gap-1.5 font-semibold text-status-foreground">
                      <AlertCircle className="h-4 w-4 shrink-0 text-status-foreground" />
                      <span>Faculty Feedback / Revision Reason:</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-card p-2.5 text-ink border border-status-border font-medium leading-relaxed">
                      {editLogRemarks || "No specific feedback was provided. Please verify the entry details and resubmit."}
                    </p>
                  </div>
                )
              }
              primary={
                <Button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    (!dynamicProcedureFields && (requires("competencyLevel") || (!recordDetailsEnabled && Boolean(config?.enabledFeatures?.procedureExperience))) && (!competencyLevels.length || !form.experience))
                  }
                >
                  {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {editLogStatus === "rejected" ? (
                    <>
                      <RotateCcw className="mr-1.5 h-4 w-4" /> Resubmit for review
                    </>
                  ) : editLogId ? (
                    "Update procedure"
                  ) : (
                    "Send to faculty"
                  )}
                </Button>
              }
              secondaryLabel="Cancel"
              submitting={isSubmitting}
            >
              <FreshFormSection mobile={isMobile} section={FORM_SECTIONS[0]}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Date" isAiFilled={aiFilledFields.has("date")}><Input aria-label="Date" type="date" value={form.date} onChange={(e) => { setForm({ ...form, date: e.target.value }); recordManualEdit("date"); }} required /></Field>
                  {showProcedureGroups && (
                    <Field label="Procedure group" isAiFilled={aiFilledFields.has("group")}>
                      <Select value={form.group} onValueChange={(value: ProcedureGroup) => setGroup(value)}>
                        <SelectTrigger aria-label="Procedure group"><SelectValue placeholder="Select a procedure group" /></SelectTrigger>
                        <SelectContent>{Object.keys(PROCEDURE_GROUPS).map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}</SelectContent>
                      </Select>
                    </Field>
                  )}
                </div>
                {showCatalogSuggestions && PROCEDURE_REQUIREMENTS.length > 0 && (
                  <Field label="Laboratory activity">
                    <Select value="" onValueChange={(id) => {
                      const procedure = PROCEDURE_REQUIREMENTS.find((item) => String(item.id) === id);
                      if (procedure) {
                        setForm((previous) => ({ ...previous, procedureName: procedure.name }));
                        recordManualEdit("procedureName");
                      }
                    }}>
                      <SelectTrigger aria-label="Laboratory activity"><SelectValue placeholder="Choose an activity or enter one below" /></SelectTrigger>
                      <SelectContent>
                        {PROCEDURE_REQUIREMENTS.map((item) => (
                          <SelectItem key={item.id} value={String(item.id)}>{item.group} · {item.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                <Field label="Procedure" isAiFilled={aiFilledFields.has("procedureName")}>
                  {isFreeTextProcedures ? (
                    <Input aria-label="Procedure" value={form.procedureName} onChange={(e) => { setForm({ ...form, procedureName: e.target.value }); recordManualEdit("procedureName"); }} placeholder="Enter procedure name" required />
                  ) : (
                    <Select value={form.procedureName} onValueChange={(value) => { setForm({ ...form, procedureName: value }); recordManualEdit("procedureName"); }}>
                      <SelectTrigger aria-label="Procedure"><SelectValue placeholder="Select a required procedure" /></SelectTrigger>
                      <SelectContent>{(PROCEDURE_GROUPS[form.group] || []).map((procedure) => <SelectItem key={procedure} value={procedure}>{procedure}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                </Field>
              </FreshFormSection>
              <FreshFormSection mobile={isMobile} section={FORM_SECTIONS[1]}>
                {procedureDetailsField ? (
                  <Field label="Details" isAiFilled={aiFilledFields.has("diagnosis")}>
                    <Textarea
                      aria-label="Details"
                      value={form.diagnosis}
                      onChange={(e) => { setForm({ ...form, diagnosis: e.target.value }); recordManualEdit("diagnosis"); }}
                      placeholder="Enter procedure details"
                      rows={3}
                      required
                    />
                  </Field>
                ) : dynamicProcedureFields ? (
                  activeProcedureFields.length > 0 && (
                    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                      {activeProcedureFields.map((field) => {
                        const isReq = requires(field.id);
                        const val = getDynamicFieldValue(field.id);
                        const origVal = editLogId ? getOriginalDynamicFieldValue(field.id) : "";
                        const baseOptions = field.options ?? [];
                        const displayOptions = origVal && !baseOptions.includes(origVal)
                          ? [...baseOptions, origVal]
                          : baseOptions;
                        const spanFull = field.type === "textarea" || field.type === "radio";
                        const label = `${field.label}${isReq ? " *" : " (optional)"}`;
                        const keyMap: Record<string, string> = {
                          patientAge: "age",
                          sex: "sex",
                          patientUhid: "patientUhid",
                          diagnosis: "diagnosis",
                          setting: "setting",
                          competencyLevel: "experience",
                        };
                        const editKey = keyMap[field.id] || ("customFields." + field.id);
                        const isAi = aiFilledFields.has(editKey);

                        return (
                          <div key={field.id} className={spanFull ? "sm:col-span-2" : undefined}>
                            <Field label={label} isAiFilled={isAi}>
                              {field.type === "textarea" ? (
                                <Textarea
                                  aria-label={field.label}
                                  value={val}
                                  onChange={(e) => setDynamicFieldValue(field.id, e.target.value)}
                                  maxLength={8000}
                                  rows={3}
                                  required={isReq}
                                />
                              ) : field.type === "select" ? (
                                <Select
                                  value={val}
                                  onValueChange={(next) => setDynamicFieldValue(field.id, next === "__none__" ? "" : next)}
                                >
                                  <SelectTrigger aria-label={field.label}>
                                    <SelectValue placeholder={`Select ${field.label.toLowerCase()}`} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {!isReq && <SelectItem value="__none__">Not recorded</SelectItem>}
                                    {displayOptions.map((opt) => (
                                      <SelectItem key={opt} value={opt}>
                                        {opt === origVal && !baseOptions.includes(opt) ? `${opt} (previous)` : opt}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ) : field.type === "radio" ? (
                                <div role="radiogroup" aria-label={field.label} className="flex flex-wrap items-center gap-2 pt-0.5">
                                  {displayOptions.map((opt) => {
                                    const checked = val === opt;
                                    return (
                                      <label
                                        key={opt}
                                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                                          checked
                                            ? "border-forest bg-mist text-forest"
                                            : "border-line-soft bg-white text-ink hover:bg-mist"
                                        }`}
                                      >
                                        <input
                                          type="radio"
                                          name={`proc-field-${field.id}`}
                                          checked={checked}
                                          onChange={() => setDynamicFieldValue(field.id, opt)}
                                          className="h-3.5 w-3.5 accent-forest"
                                        />
                                        <span>{opt === origVal && !baseOptions.includes(opt) ? `${opt} (previous)` : opt}</span>
                                      </label>
                                    );
                                  })}
                                  {!isReq && val && (
                                    <button
                                      type="button"
                                      onClick={() => setDynamicFieldValue(field.id, "")}
                                      className="ml-1 text-xs font-medium text-helper underline hover:text-ink"
                                    >
                                      Clear
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <Input
                                  aria-label={field.label}
                                  value={val}
                                  onChange={(e) => setDynamicFieldValue(field.id, e.target.value)}
                                  inputMode={field.id === "patientUhid" ? "numeric" : undefined}
                                  maxLength={isBuiltInProcedureField(field.id) ? 160 : 500}
                                  placeholder={field.id === "patientAge" ? "Age with unit" : undefined}
                                  required={isReq}
                                />
                              )}
                            </Field>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <>
                    <div className={`grid gap-4 ${hideUhid ? "sm:grid-cols-1" : "sm:grid-cols-2"}`}>
                      {isFreeTextProcedures && !procedureDetailsField && !recordDetailsEnabled && (
                        <>
                          <Field label="Diagnosis" isAiFilled={aiFilledFields.has("diagnosis")}><Input aria-label="Diagnosis" value={form.diagnosis} onChange={(e) => { setForm({ ...form, diagnosis: e.target.value }); recordManualEdit("diagnosis"); }} placeholder={showProcedureGroups ? "Enter diagnosis" : "e.g. Tinea Corporis"} required /></Field>
                          <Field label="Sex" isAiFilled={aiFilledFields.has("sex")}><Input aria-label="Sex" value={form.sex} onChange={(e) => { setForm({ ...form, sex: e.target.value }); recordManualEdit("sex"); }} placeholder="e.g. Male" required /></Field>
                        </>
                      )}
                      {!hideProcedureAge && <Field label={`Age${recordDetailsEnabled ? requires("patientAge") ? " *" : " (optional)" : ""}`} isAiFilled={aiFilledFields.has("age")}><Input aria-label="Age" value={form.age} onChange={(e) => { setForm({ ...form, age: e.target.value }); recordManualEdit("age"); }} placeholder="Age with unit" maxLength={160} required={!recordDetailsEnabled || requires("patientAge")} /></Field>}
                    </div>
                    {recordDetailsEnabled && (
                      <details
                        open={!isMobile || requires("sex") || requires("patientUhid") || requires("diagnosis") || requires("setting")}
                        className="rounded-xl border border-line-soft bg-mist/30 p-3 md:border-0 md:bg-transparent md:p-0"
                      >
                        <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-forest md:hidden">
                          Additional clinical details
                        </summary>
                        <div className="mt-3 grid min-w-0 gap-4 sm:grid-cols-2 md:mt-0">
                          <Field label={`Sex${requires("sex") ? " *" : " (optional)"}`} isAiFilled={aiFilledFields.has("sex")}>
                            <Select value={form.sex} onValueChange={(sex) => { setForm({ ...form, sex: sex === "__none__" ? "" : sex }); recordManualEdit("sex"); }}>
                              <SelectTrigger aria-label="Sex"><SelectValue placeholder="Select sex" /></SelectTrigger>
                              <SelectContent>{!requires("sex") && <SelectItem value="__none__">Not recorded</SelectItem>}{PROCEDURE_SEX_OPTIONS.map((sex) => <SelectItem key={sex} value={sex}>{sex}</SelectItem>)}</SelectContent>
                            </Select>
                          </Field>
                          <Field label={`De-identified patient ID (IP/OP number)${requires("patientUhid") ? " *" : " (optional)"}`} isAiFilled={aiFilledFields.has("patientUhid")}>
                            <Input aria-label="De-identified patient ID (IP/OP number)" inputMode="numeric" value={form.patientUhid} onChange={(e) => { setForm({ ...form, patientUhid: e.target.value }); recordManualEdit("patientUhid"); }} maxLength={160} required={requires("patientUhid")} />
                          </Field>
                          <div className="sm:col-span-2"><Field label={`Diagnosis or indication${requires("diagnosis") ? " *" : " (optional)"}`} isAiFilled={aiFilledFields.has("diagnosis")}>
                            <Textarea aria-label="Diagnosis or indication" value={form.diagnosis} onChange={(e) => { setForm({ ...form, diagnosis: e.target.value }); recordManualEdit("diagnosis"); }} maxLength={8000} required={requires("diagnosis")} />
                          </Field></div>
                          <Field label={`Setting${requires("setting") ? " *" : " (optional)"}`} isAiFilled={aiFilledFields.has("setting")}>
                            <Select value={form.setting} onValueChange={(setting) => { setForm({ ...form, setting: setting === "__none__" ? "" : setting }); recordManualEdit("setting"); }}>
                              <SelectTrigger aria-label="Setting"><SelectValue placeholder="Select setting" /></SelectTrigger>
                              <SelectContent>{!requires("setting") && <SelectItem value="__none__">Not recorded</SelectItem>}{PROCEDURE_SETTINGS.map((setting) => <SelectItem key={setting} value={setting}>{setting}</SelectItem>)}</SelectContent>
                            </Select>
                          </Field>
                        </div>
                      </details>
                    )}
                  </>
                )}
                {!dynamicProcedureFields && showProcedureExperience && (!procedureDetailsField || catalogLayoutEnabled) && (
                  <Field label={recordDetailsEnabled ? `Role level${requires("competencyLevel") ? " *" : " (optional)"}` : "Competency level"} isAiFilled={aiFilledFields.has("experience")}>
                    <Select value={form.experience} onValueChange={(value) => { setForm({ ...form, experience: value }); recordManualEdit("experience"); }}>
                      <SelectTrigger aria-label={recordDetailsEnabled ? "Role level" : "Competency level"}><SelectValue placeholder="Select a level" /></SelectTrigger>
                      <SelectContent>
                        {recordDetailsEnabled && !requires("competencyLevel") && <SelectItem value="N/A">Not recorded</SelectItem>}
                        {competencyLevels.map((c) => <SelectItem key={c.id} value={c.value}>{c.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {competencyLevels.length === 0 && (
                      <p className="text-sm text-soft-ink">No competency levels are set up for your department. Ask your HOD to add them in Department Settings.</p>
                    )}
                  </Field>
                )}

                <Field label="Reviewing faculty member">
                  <Select value={form.supervisorId} onValueChange={(value) => setForm({ ...form, supervisorId: value })}>
                    <SelectTrigger aria-label="Reviewing faculty member"><SelectValue placeholder="Select a faculty member" /></SelectTrigger>
                    <SelectContent>
                      {professors.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </FreshFormSection>
            </FreshFormShell>
          </ResponsiveModalContent>
        </ResponsiveModal>
      </div>

      {!hideProcedureProgress && (
        <>
          {user?.studentProfileId && <CompletionTargets studentId={user.studentProfileId} revision={logs} legacy={<>
          {!PROCEDURE_REQUIREMENTS.length && <p className="rounded-xl bg-mist p-4 text-sm text-forest">{hideUhid && isFreeTextProcedures ? "Procedure names can be entered directly. This demo department has no configured procedure list or target." : "Your HOD has not configured procedure types for this department yet."}</p>}
          {(PROCEDURE_REQUIREMENTS.length > 0 || !hideUhid) && <div className="grid gap-4 md:grid-cols-2">
            {(Object.keys(PROCEDURE_GROUPS) as ProcedureGroup[]).map((group) => {
              const completed = logs.filter((log) => log.procedureGroup === group && log.status !== "rejected").length;
              return (
                <Card key={group} className={group === "emergency" ? "border-line-soft" : "border-line-soft"}>
                  <CardContent className="flex items-center justify-between p-5">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-helper">{groupNames[group]}</p>
                      <p className="mt-1 text-2xl font-bold text-ink">{completed} logged</p>
                    </div>
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-mist text-forest"><Stethoscope className="h-5 w-5" /></div>
                  </CardContent>
                </Card>
              );
            })}
          </div>}


          {!isFreeTextProcedures && (!hideUhid || hasProcedureTarget) && <div className="flex items-center gap-3 rounded-2xl border border-status-border bg-status p-4">
            <AlertCircle className="h-5 w-5 text-status-foreground" />
            <p className="text-xs text-status-foreground"><strong>{logs.length}/{REQUIRED_PROCEDURE_COUNT}</strong> required procedures logged. Continue adding procedures from the departmental list.</p>
          </div>}

          {!isFreeTextProcedures && (!hideUhid || hasProcedureTarget) && <Card>
            <CardHeader className="border-b border-line-soft">
              <CardTitle className="text-lg">Number of procedures required</CardTitle>
              <p className="text-xs text-helper">The total is calculated from the procedure targets configured by your HOD.</p>
            </CardHeader>
            <CardContent className="p-0">
              <div className="space-y-2 p-3 md:hidden">
                {PROCEDURE_REQUIREMENTS.map((requirement) => {
                  const logged = loggedCounts[requirement.name] ?? 0;
                  const remaining = Math.max(requirement.required - logged, 0);
                  return (
                    <div key={requirement.name} className="rounded-xl border border-line-soft bg-white p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-ink">{requirement.name}</p>
                        {!isFreeTextProcedures && (
                          <Badge variant="outline" className="shrink-0 border-line-soft bg-mist text-forest text-[11px]">
                            {groupNames[requirement.group]}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-4 text-xs text-helper">
                        <span>Logged: <strong className="text-ink">{logged}</strong></span>
                        <span>Required: <strong className="text-forest">{requirement.required}</strong></span>
                        <span>Remaining: <strong className="text-ink">{remaining}</strong></span>
                      </div>
                    </div>
                  );
                })}
                <div className="rounded-xl border border-line-soft bg-mist p-3 flex items-center justify-between text-xs font-bold">
                  <span className="text-ink">Combined target</span>
                  <span className="text-forest">{REQUIRED_PROCEDURE_COUNT} required · {Math.max(REQUIRED_PROCEDURE_COUNT - logs.length, 0)} remaining</span>
                </div>
              </div>
              <div className="hidden md:block">
                <Table>
                <TableHeader>
                  <TableRow><TableHead>Procedure</TableHead>{!isFreeTextProcedures && <TableHead>Group</TableHead>}<TableHead>Logged</TableHead><TableHead>Required</TableHead><TableHead>Remaining</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {PROCEDURE_REQUIREMENTS.map((requirement) => {
                    const logged = loggedCounts[requirement.name] ?? 0;
                    return (
                      <TableRow key={requirement.name}>
                        <TableCell className="font-semibold">{requirement.name}</TableCell>
                        {!isFreeTextProcedures && <TableCell><Badge variant="outline" className="border-line-soft bg-mist text-forest">{groupNames[requirement.group]}</Badge></TableCell>}
                        <TableCell>{logged}</TableCell>
                        <TableCell className="font-bold text-forest">{requirement.required}</TableCell>
                        <TableCell>{Math.max(requirement.required - logged, 0)}</TableCell>
                      </TableRow>
                    );
                  })}
                  <TableRow className="bg-mist">
                    <TableCell className="font-bold" colSpan={3}>Combined target</TableCell>
                    <TableCell className="font-bold text-forest">{REQUIRED_PROCEDURE_COUNT}</TableCell>
                    <TableCell className="font-bold">{Math.max(REQUIRED_PROCEDURE_COUNT - logs.length, 0)}</TableCell>
                  </TableRow>
                </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>}
          </>} />}
        </>
      )}

      <Card>
        <CardHeader className="border-b border-line-soft"><CardTitle className="text-lg">Procedure entries sent</CardTitle></CardHeader>
        <MobileRecordFilters filters={mobileFilters} searchLabel="Search procedures" />
        <CardContent className="p-0">
          {loading ? (
            <div className="flex h-48 flex-col items-center justify-center space-y-4">
              <Loader2 className="h-8 w-8 animate-spin text-forest" />
              <p className="text-sm font-medium text-helper">Loading procedures...</p>
            </div>
          ) : mobileLogs.length === 0 ? (
            <Empty className="py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon"><Stethoscope className="h-6 w-6" /></EmptyMedia>
                <EmptyTitle>{logs.length ? "No matching procedures" : "No procedures logged yet"}</EmptyTitle>
                <EmptyDescription>{logs.length ? "Change your search or clear the filters above." : "Record your procedure exposure to start building your competency history."}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button onClick={() => setOpen(true)}>Log procedure</Button>
              </EmptyContent>
            </Empty>
          ) : (
            <>
              <div className="space-y-3 p-3 md:hidden">
                {mobileLogs.map((log) => (
                  <div key={log.id} className="rounded-xl border border-line-soft bg-white p-3.5 shadow-sm space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-helper">
                          <span className="font-bold text-ink">#{log.number}</span>
                          <span>{formatLogbookDate(log.date)}</span>
                          {!hideProcedureAge && (log.patientAge || log.age) && log.patientAge !== "N/A" && (
                            <span>· {log.patientAge || log.age}</span>
                          )}
                        </div>
                        <p className="mt-1 font-semibold text-ink">{log.procedureName}</p>
                        {showProcedureGroups && (
                          <Badge variant="outline" className="mt-1.5 border-line-soft bg-mist text-forest">
                            {groupNames[log.procedureGroup as ProcedureGroup] || log.procedureGroup}
                          </Badge>
                        )}
                      </div>
                      <div className="shrink-0">{statusBadge(log.status)}</div>
                    </div>
                    {recordDetailsEnabled && (!dynamicProcedureFields || activeProcedureFields.length > 0) && (
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-forest">Entry details</summary>
                        <ProcedureClinicalDetails entry={log} fields={dynamicProcedureFields ? activeProcedureFields : undefined} />
                      </details>
                    )}
                    {log.status !== "pending" && log.facultyRemarks && (
                      <p className={`whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-xs ${log.status === "rejected" ? "bg-status text-status-foreground font-medium" : "bg-mist/50 text-soft-ink"}`}>
                        {log.facultyRemarks}
                      </p>
                    )}
                    {(log.status === "rejected" || log.status === "pending") && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-line-soft/60">
                        {log.status === "rejected" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-[44px] border-status-border text-status-foreground bg-status hover:bg-status hover:text-status-foreground font-semibold text-xs gap-1.5 px-3"
                            onClick={() => openLogEditor(log, true)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                          </Button>
                        ) : (
                          <>
                            <Button variant="outline" size="sm" className="min-h-[44px] text-forest border-line-soft hover:bg-mist" onClick={() => openLogEditor(log, false)}>
                              <Edit3 className="mr-1.5 h-4 w-4" /> Edit
                            </Button>
                            <Button variant="ghost" size="sm" aria-label={`Delete procedure ${log.number}`} className="min-h-[44px] text-status-foreground hover:text-status-foreground hover:bg-status" onClick={() => handleDeleteProcedureLog(log.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block">
                <Table>
              <TableHeader><TableRow><TableHead>Number</TableHead><TableHead>Date</TableHead>{showProcedureGroups && <TableHead>Group</TableHead>}<TableHead>Procedure</TableHead>{procedureDetailsField && <TableHead>Details</TableHead>}{!hideProcedureAge && <TableHead>{ageField?.label || "Age"}</TableHead>}{showProcedureExperience && <TableHead>{roleField?.label || "Competency level"}</TableHead>}{showProcedureExperience && <TableHead>Verified competency</TableHead>}<TableHead>Remarks</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-bold">{log.number}</TableCell>
                    <TableCell>{formatLogbookDate(log.date)}</TableCell>
                    {showProcedureGroups && <TableCell><Badge variant="outline" className="border-line-soft bg-mist text-forest">{groupNames[log.procedureGroup as ProcedureGroup] || log.procedureGroup}</Badge></TableCell>}
                    <TableCell className="font-semibold">{log.procedureName}
                      {recordDetailsEnabled && (!dynamicProcedureFields || activeProcedureFields.length > 0) && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs font-medium text-forest">Entry details</summary>
                          <ProcedureClinicalDetails entry={log} fields={dynamicProcedureFields ? activeProcedureFields : undefined} />
                        </details>
                      )}
                    </TableCell>
                    {procedureDetailsField && <TableCell className="text-xs max-w-[200px] truncate" title={log.diagnosis || ""}>{log.diagnosis || "—"}</TableCell>}
                    {!hideProcedureAge && <TableCell>{dynamicProcedureFields && (log.patientAge === "N/A" || !log.patientAge) ? "—" : (log.patientAge || log.age)}</TableCell>}
                    {showProcedureExperience && <TableCell className="text-xs">{dynamicProcedureFields && (log.competencyLevel === "N/A" || !log.competencyLevel) ? "—" : log.competencyLevel}</TableCell>}
                    {showProcedureExperience && <TableCell className="text-xs">{log.facultyVerifiedLevel ? (competencyLevels.find(c => c.value === log.facultyVerifiedLevel)?.name || log.facultyVerifiedLevel) : 'Pending verification'}</TableCell>}
                    <TableCell className="text-xs max-w-[160px]">
                      {log.status === "pending"
                        ? <span className="text-helper">—</span>
                        : log.status === "rejected"
                          ? <span title={log.facultyRemarks || "No remark"} className={`block truncate cursor-help font-medium ${log.facultyRemarks ? "text-status-foreground" : "text-helper"}`}>
                              {log.facultyRemarks || "No remark"}
                            </span>
                          : log.facultyRemarks
                            ? <span title={log.facultyRemarks} className="block truncate cursor-help text-soft-ink">{log.facultyRemarks}</span>
                            : <span className="text-helper">No remark</span>}
                    </TableCell>
                    <TableCell>{statusBadge(log.status)}</TableCell>
                    <TableCell className="text-right">
                      {log.status === "rejected" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-status-border text-status-foreground bg-status hover:bg-status hover:text-status-foreground font-semibold text-xs gap-1.5 h-8 px-2.5"
                          onClick={() => openLogEditor(log, true)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Resubmit
                        </Button>
                      ) : log.status === "pending" ? (
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="sm" className="text-forest hover:text-forest hover:bg-mist" onClick={() => openLogEditor(log, false)}>
                            <Edit3 className="h-4 w-4" />
                          </Button>
                          <Button variant="ghost" size="sm" className="text-status-foreground hover:text-status-foreground hover:bg-status" onClick={() => handleDeleteProcedureLog(log.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children, isAiFilled }: { label: string; children: React.ReactNode; isAiFilled?: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Label>{label}</Label>
        {isAiFilled && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-mint/40 text-forest border border-mint">
            <Check className="h-2.5 w-2.5" />
            <span>Filled</span>
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function statusBadge(status: ProcedureLog["status"]) {
  if (status === "verified") return <Badge className={statusBadgeClasses("verified")}><CheckCircle2 className="mr-1 h-3 w-3" /> Verified</Badge>;
  if (status === "rejected") return <Badge className={statusBadgeClasses("rejected")}><AlertCircle className="mr-1 h-3 w-3" /> Rejected</Badge>;
  return <Badge className={statusBadgeClasses("pending")}><Clock className="mr-1 h-3 w-3" /> Pending</Badge>;
}
