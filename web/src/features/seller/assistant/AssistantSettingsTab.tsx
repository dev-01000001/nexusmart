"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, Info, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { DiscardDialog, ErrorState, StatusBadge } from "@/components/app";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SiteAssistantWidget } from "@/features/assistant";
import { useSellerContext } from "@/features/seller/SellerShell";
import {
  formatAdoptionRatePct,
  normalizeSuggestReplySettings,
  normalizeSuggestReplyStats,
  type SellerSuggestReplyStats,
} from "@/features/seller/sellerSuggestReplyHelpers";
import { ApiError, api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  ASSISTANT_PROFILE_LIMITS,
  ASSISTANT_TONE_OPTIONS,
  HANDOFF_PRESET_TOPIC_OPTIONS,
  KNOWLEDGE_CATEGORY_OPTIONS,
  WORK_HOURS_TIMEZONE,
  countRunes,
  createDefaultAssistantProfile,
  createDefaultWorkHours,
  formStateToProfilePayload,
  formatHourLabel,
  isAllDayWorkHours,
  isProfileFormDirty,
  isWorkHoursDirty,
  normalizeAssistantProfile,
  normalizeWorkHoursConfig,
  profileToFormState,
  profileToUpdatePayload,
  resolveAssistantProfileSaveError,
  validateProfileFormClient,
  validateWorkHoursClient,
  type AssistantProfile,
  type AssistantProfileFormKnowledgeItem,
  type AssistantProfileFormState,
  type AssistantTone,
  type AssistantWorkHours,
  type FieldErrorMap,
  type HandoffPresetTopic,
  type KnowledgeCategory,
} from "./assistantHelpers";

const HOURS_0_23 = Array.from({ length: 24 }, (_, idx) => idx);

export interface AssistantSettingsTabProps {
  shopId: string;
  brandName: string;
  previewSiteUrl?: string;
  onDirtyChange?: (dirty: boolean) => void;
  registerDiscard?: (fn: () => void) => void;
}

export function AssistantSettingsTab({
  shopId,
  brandName,
  previewSiteUrl,
  onDirtyChange,
  registerDiscard,
}: AssistantSettingsTabProps) {
  const { showToast } = useSellerContext();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const faqCounterRef = useRef(0);
  const pendingFocusFaqKeyRef = useRef<string | null>(null);
  const faqQuestionRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());

  // Main profile state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedProfile, setSavedProfile] = useState<AssistantProfile>(() =>
    createDefaultAssistantProfile(shopId)
  );
  const [form, setForm] = useState<AssistantProfileFormState>(() =>
    profileToFormState(createDefaultAssistantProfile(shopId))
  );
  const [enabledSaving, setEnabledSaving] = useState(false);
  const [enabledError, setEnabledError] = useState("");

  // Work hours state (backed by /api/seller/assistant/work-hours)
  const [savedWorkHours, setSavedWorkHours] = useState<AssistantWorkHours>(() =>
    createDefaultWorkHours()
  );
  const [workHours, setWorkHours] = useState<AssistantWorkHours>(() => createDefaultWorkHours());
  const [workHoursMode, setWorkHoursMode] = useState<"all_day" | "custom">("all_day");
  const [workHoursUnavailable, setWorkHoursUnavailable] = useState(false);

  // Save state & errors
  const [saving, setSaving] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  const [formError, setFormError] = useState("");
  const [previewKey, setPreviewKey] = useState(0);

  // Suggest-reply settings & 30-day stats (immediate toggle)
  const [suggestLoading, setSuggestLoading] = useState(true);
  const [suggestUnavailable, setSuggestUnavailable] = useState(false);
  const [suggestEnabled, setSuggestEnabled] = useState(true);
  const [suggestUpdatedAt, setSuggestUpdatedAt] = useState("");
  const [suggestSaving, setSuggestSaving] = useState(false);
  const [suggestError, setSuggestError] = useState("");
  const [suggestStats, setSuggestStats] = useState<SellerSuggestReplyStats | null>(null);
  const [suggestStatsError, setSuggestStatsError] = useState("");

  const loadSuggestReplyData = useCallback(async (signal?: AbortSignal) => {
    setSuggestLoading(true);
    setSuggestUnavailable(false);
    setSuggestError("");
    setSuggestStatsError("");
    try {
      const [settingsRes, statsRes] = await Promise.allSettled([
        api<unknown>("/api/seller/assistant/settings", { signal }),
        api<unknown>("/api/seller/assistant/suggest-reply/stats?days=30", { signal }),
      ]);
      if (signal?.aborted) return;

      if (settingsRes.status === "fulfilled") {
        const cfg = normalizeSuggestReplySettings(settingsRes.value);
        setSuggestEnabled(cfg.suggest_reply_enabled);
        setSuggestUpdatedAt(cfg.updated_at ?? "");
      } else {
        const err = settingsRes.reason;
        if (
          err instanceof ApiError &&
          (err.status === 404 || err.status === 503 || err.status === 0)
        ) {
          setSuggestUnavailable(true);
        } else {
          setSuggestError(
            getErrorMessage(err, "Không thể tải cài đặt gợi ý trả lời AI. Vui lòng thử lại.")
          );
        }
      }

      if (statsRes.status === "fulfilled") {
        setSuggestStats(normalizeSuggestReplyStats(statsRes.value));
      } else {
        setSuggestStats(null);
        setSuggestStatsError(
          "Không thể tải thống kê 30 ngày lúc này. Vui lòng chọn Tải lại hoặc thử lại sau."
        );
      }
    } finally {
      if (!signal?.aborted) {
        setSuggestLoading(false);
      }
    }
  }, []);

  const loadAll = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    setWorkHoursUnavailable(false);
    try {
      const [profileRes, hoursRes] = await Promise.allSettled([
        api<unknown>("/api/seller/assistant/profile", { signal }),
        api<unknown>("/api/seller/assistant/work-hours", { signal }),
      ]);
      if (signal?.aborted) return;

      if (profileRes.status === "fulfilled") {
        const normalized = normalizeAssistantProfile(profileRes.value);
        setSavedProfile(normalized);
        setForm(profileToFormState(normalized));
        setFieldErrors({});
        setFormError("");
      } else {
        setLoadError(
          getErrorMessage(profileRes.reason, "Không thể tải cài đặt Trợ lý AI. Vui lòng thử lại.")
        );
      }

      if (hoursRes.status === "fulfilled") {
        const normalizedHours = normalizeWorkHoursConfig(hoursRes.value);
        setSavedWorkHours(normalizedHours);
        setWorkHours(normalizedHours);
        setWorkHoursMode(isAllDayWorkHours(normalizedHours) ? "all_day" : "custom");
      } else {
        setWorkHoursUnavailable(true);
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    void loadSuggestReplyData(ctrl.signal);
    return () => ctrl.abort();
  }, [loadAll, loadSuggestReplyData]);

  // Focus newly added FAQ question input immediately after render.
  useEffect(() => {
    const targetKey = pendingFocusFaqKeyRef.current;
    if (!targetKey) return;
    const input = faqQuestionRefs.current.get(targetKey);
    if (input) {
      pendingFocusFaqKeyRef.current = null;
      input.focus();
      input.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [form.knowledge]);

  const profileDirty = useMemo(
    () => !loading && !loadError && isProfileFormDirty(form, savedProfile),
    [loading, loadError, form, savedProfile]
  );

  const workHoursDirty = useMemo(
    () => !loading && !workHoursUnavailable && isWorkHoursDirty(workHours, savedWorkHours),
    [loading, workHoursUnavailable, workHours, savedWorkHours]
  );

  const isDirty = profileDirty || workHoursDirty;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleDiscard = useCallback(() => {
    setForm(profileToFormState(savedProfile));
    setWorkHours(savedWorkHours);
    setWorkHoursMode(isAllDayWorkHours(savedWorkHours) ? "all_day" : "custom");
    setFieldErrors({});
    setFormError("");
  }, [savedProfile, savedWorkHours]);

  useEffect(() => {
    registerDiscard?.(handleDiscard);
  }, [registerDiscard, handleDiscard]);

  const clearFieldError = useCallback((path: string) => {
    setFieldErrors((prev) => {
      if (!(path in prev)) return prev;
      const next = { ...prev };
      delete next[path];
      return next;
    });
  }, []);

  const focusFieldByPath = useCallback((path: string) => {
    const root = rootRef.current;
    if (!root) return;
    const escaped = path.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const target = root.querySelector<HTMLElement>(`[data-field-path="${escaped}"]`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    const focusable = target.matches("input, textarea, select, button")
      ? target
      : target.querySelector<HTMLElement>("input, textarea, select, button");
    focusable?.focus({ preventScroll: true });
  }, []);

  // Immediate save for website assistant enable/disable switch.
  const handleToggleWebsiteEnabled = async (nextEnabled: boolean) => {
    if (enabledSaving || loading || Boolean(loadError)) return;
    const prevEnabled = savedProfile.enabled;
    setEnabledSaving(true);
    setEnabledError("");
    setForm((prev) => ({ ...prev, enabled: nextEnabled }));
    try {
      const payload = profileToUpdatePayload(savedProfile, { enabled: nextEnabled });
      const res = await api<unknown>("/api/seller/assistant/profile", {
        method: "PUT",
        body: payload,
      });
      const updated = normalizeAssistantProfile(res);
      setSavedProfile((prev) => ({
        ...prev,
        enabled: updated.enabled,
        updated_at: updated.updated_at ?? prev.updated_at,
      }));
      setForm((prev) => ({ ...prev, enabled: updated.enabled }));
      setPreviewKey((k) => k + 1);
      showToast(
        updated.enabled
          ? "Đã bật Trợ lý AI trên website cửa hàng."
          : "Đã tắt Trợ lý AI trên website cửa hàng."
      );
    } catch (err) {
      setForm((prev) => ({ ...prev, enabled: prevEnabled }));
      setEnabledError(
        getErrorMessage(err, "Không thể cập nhật trạng thái Trợ lý AI. Vui lòng thử lại.")
      );
    } finally {
      setEnabledSaving(false);
    }
  };

  // Immediate save for inbox suggest-reply switch.
  const handleToggleSuggestReply = async (nextEnabled: boolean) => {
    if (suggestSaving || suggestLoading || suggestUnavailable) return;
    const prevEnabled = suggestEnabled;
    setSuggestEnabled(nextEnabled);
    setSuggestSaving(true);
    setSuggestError("");
    try {
      const raw = await api<unknown>("/api/seller/assistant/settings", {
        method: "PUT",
        body: { suggest_reply_enabled: nextEnabled },
      });
      const cfg = normalizeSuggestReplySettings(raw, nextEnabled);
      setSuggestEnabled(cfg.suggest_reply_enabled);
      if (cfg.updated_at) setSuggestUpdatedAt(cfg.updated_at);
      showToast(
        cfg.suggest_reply_enabled
          ? "Đã bật gợi ý trả lời AI trong mục Tin nhắn."
          : "Đã tắt gợi ý trả lời AI trong mục Tin nhắn."
      );
    } catch (err) {
      setSuggestEnabled(prevEnabled);
      setSuggestError(
        getErrorMessage(err, "Không thể cập nhật cài đặt gợi ý trả lời AI. Vui lòng thử lại.")
      );
    } finally {
      setSuggestSaving(false);
    }
  };

  // Form field mutators
  const handleAddStarterPrompt = () => {
    if (form.starter_prompts.length >= ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount) return;
    setForm((prev) => ({ ...prev, starter_prompts: [...prev.starter_prompts, ""] }));
    clearFieldError("starter_prompts");
  };

  const handleUpdateStarterPrompt = (idx: number, value: string) => {
    setForm((prev) => {
      const next = [...prev.starter_prompts];
      next[idx] = value;
      return { ...prev, starter_prompts: next };
    });
    clearFieldError(`starter_prompts[${idx}]`);
  };

  const handleRemoveStarterPrompt = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      starter_prompts: prev.starter_prompts.filter((_, i) => i !== idx),
    }));
    setFieldErrors({});
  };

  const handleAddKnowledgeItem = () => {
    if (form.knowledge.length >= ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount) return;
    faqCounterRef.current += 1;
    const localKey = `faq-new-${Date.now()}-${faqCounterRef.current}`;
    pendingFocusFaqKeyRef.current = localKey;
    const newItem: AssistantProfileFormKnowledgeItem = {
      id: "",
      localKey,
      category: "other",
      question: "",
      answer: "",
      enabled: true,
    };
    setForm((prev) => ({ ...prev, knowledge: [...prev.knowledge, newItem] }));
    clearFieldError("knowledge");
  };

  const handleUpdateKnowledgeItem = (
    idx: number,
    patch: Partial<
      Pick<AssistantProfileFormKnowledgeItem, "category" | "question" | "answer" | "enabled">
    >
  ) => {
    setForm((prev) => {
      const next = prev.knowledge.map((item, i) => (i === idx ? { ...item, ...patch } : item));
      return { ...prev, knowledge: next };
    });
    if (patch.category !== undefined) clearFieldError(`knowledge[${idx}].category`);
    if (patch.question !== undefined) clearFieldError(`knowledge[${idx}].question`);
    if (patch.answer !== undefined) clearFieldError(`knowledge[${idx}].answer`);
  };

  const handleRemoveKnowledgeItem = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      knowledge: prev.knowledge.filter((_, i) => i !== idx),
    }));
    setFieldErrors({});
  };

  const handleTogglePresetTopic = (topic: HandoffPresetTopic, checked: boolean) => {
    setForm((prev) => {
      const set = new Set<HandoffPresetTopic>(prev.handoff_preset_topics);
      if (checked) set.add(topic);
      else set.delete(topic);
      const ordered = HANDOFF_PRESET_TOPIC_OPTIONS.map((o) => o.value).filter((v) => set.has(v));
      return { ...prev, handoff_preset_topics: ordered };
    });
    clearFieldError("handoff_preset_topics");
  };

  const handleAddCustomTopic = () => {
    if (form.handoff_custom_topics.length >= ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount) {
      return;
    }
    setForm((prev) => ({ ...prev, handoff_custom_topics: [...prev.handoff_custom_topics, ""] }));
    clearFieldError("handoff_custom_topics");
  };

  const handleUpdateCustomTopic = (idx: number, value: string) => {
    setForm((prev) => {
      const next = [...prev.handoff_custom_topics];
      next[idx] = value;
      return { ...prev, handoff_custom_topics: next };
    });
    clearFieldError(`handoff_custom_topics[${idx}]`);
  };

  const handleRemoveCustomTopic = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      handoff_custom_topics: prev.handoff_custom_topics.filter((_, i) => i !== idx),
    }));
    setFieldErrors({});
  };

  const handleWorkHoursModeChange = (mode: "all_day" | "custom") => {
    setWorkHoursMode(mode);
    clearFieldError("work_hours");
    if (mode === "all_day") {
      setWorkHours((prev) => ({
        ...prev,
        work_start_hour: 0,
        work_end_hour: 0,
        timezone: WORK_HOURS_TIMEZONE,
      }));
    } else {
      setWorkHours((prev) => {
        if (prev.work_start_hour !== prev.work_end_hour) return prev;
        return {
          ...prev,
          work_start_hour: 8,
          work_end_hour: 22,
          timezone: WORK_HOURS_TIMEZONE,
        };
      });
    }
  };

  // Unified save: PUT profile first, then PUT work-hours if work hours changed.
  const handleSave = async () => {
    if (saving) return;
    setFormError("");

    const clientErrors: FieldErrorMap = {};
    if (profileDirty) {
      Object.assign(clientErrors, validateProfileFormClient(form));
    }
    if (workHoursDirty) {
      Object.assign(clientErrors, validateWorkHoursClient(workHours));
    }

    const firstErrorPath = Object.keys(clientErrors)[0];
    if (firstErrorPath) {
      setFieldErrors(clientErrors);
      requestAnimationFrame(() => focusFieldByPath(firstErrorPath));
      return;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      if (profileDirty) {
        const payload = formStateToProfilePayload(form);
        const res = await api<unknown>("/api/seller/assistant/profile", {
          method: "PUT",
          body: payload,
        });
        const updated = normalizeAssistantProfile(res);
        setSavedProfile(updated);
        setForm(profileToFormState(updated));
        setPreviewKey((k) => k + 1);
      }

      if (workHoursDirty) {
        const hoursRes = await api<unknown>("/api/seller/assistant/work-hours", {
          method: "PUT",
          body: {
            offline_enabled: workHours.offline_enabled,
            offline_message: workHours.offline_message.trim(),
            work_start_hour: workHours.work_start_hour,
            work_end_hour: workHours.work_end_hour,
            timezone: WORK_HOURS_TIMEZONE,
          },
        });
        const updatedHours = normalizeWorkHoursConfig(hoursRes);
        setSavedWorkHours(updatedHours);
        setWorkHours(updatedHours);
        setWorkHoursMode(isAllDayWorkHours(updatedHours) ? "all_day" : "custom");
      }

      showToast("Đã lưu cài đặt Trợ lý AI.");
    } catch (err) {
      if (err instanceof ApiError) {
        const resolved = resolveAssistantProfileSaveError(err);
        if (resolved.field) {
          setFieldErrors({ [resolved.field]: resolved.fieldReason });
          requestAnimationFrame(() => focusFieldByPath(resolved.field!));
        } else {
          setFormError(resolved.formError);
        }
      } else {
        setFormError(getErrorMessage(err, "Không thể lưu cài đặt Trợ lý AI. Vui lòng thử lại."));
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="min-w-0 max-w-3xl space-y-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (loadError) {
    return (
      <ErrorState
        title="Không thể tải cài đặt Trợ lý AI"
        description={loadError}
        onRetry={() => void loadAll()}
      />
    );
  }

  const displayNameRunes = countRunes(form.display_name.trim());
  const greetingRunes = countRunes(form.greeting.trim());
  const offlineMessageRunes = countRunes(workHours.offline_message.trim());

  return (
    <div ref={rootRef} className={cn("space-y-6", isDirty && "pb-24 md:pb-20")}>
      {formError ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>Chưa thể lưu thay đổi</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        {/* Left column: 5 ordered configuration sections */}
        <div className="min-w-0 max-w-3xl space-y-6">
          {/* 1. Hiện Trợ lý AI trên website */}
          <Card aria-labelledby="assistant-website-toggle-heading">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle id="assistant-website-toggle-heading">
                  Hiện Trợ lý AI trên website
                </CardTitle>
                <StatusBadge tone={form.enabled ? "success" : "neutral"}>
                  {form.enabled ? "Đang bật" : "Đang tắt"}
                </StatusBadge>
              </div>
              <CardDescription>
                Khách hàng thấy trợ lý trong nút Hỗ trợ trên website. Nếu cửa hàng đã tắt khối Trợ
                lý AI trong Thiết kế website thì trợ lý vẫn ẩn.
              </CardDescription>
              <CardAction>
                <Switch
                  checked={form.enabled}
                  disabled={enabledSaving}
                  onCheckedChange={(checked) => void handleToggleWebsiteEnabled(checked)}
                  aria-label="Bật hoặc tắt Trợ lý AI trên website cửa hàng"
                />
              </CardAction>
            </CardHeader>
            {enabledError ? (
              <CardContent className="pt-0">
                <FieldError>{enabledError}</FieldError>
              </CardContent>
            ) : null}
          </Card>

          {/* 2. Cách trợ lý chào khách */}
          <Card aria-labelledby="assistant-greeting-heading">
            <CardHeader>
              <CardTitle id="assistant-greeting-heading">Cách trợ lý chào khách hàng</CardTitle>
              <CardDescription>
                Đặt tên hiển thị, lời chào mở đầu, giọng điệu và các câu hỏi gợi ý trên trang chủ
                website.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <Field
                data-field-path="display_name"
                data-invalid={Boolean(fieldErrors.display_name) || undefined}
              >
                <FieldLabel htmlFor="assistant-display-name">Tên trợ lý</FieldLabel>
                <Input
                  id="assistant-display-name"
                  value={form.display_name}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, display_name: e.target.value }));
                    clearFieldError("display_name");
                  }}
                  placeholder="Trợ lý AI"
                  aria-invalid={Boolean(fieldErrors.display_name)}
                  className="bg-card"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Để trống để dùng tên mặc định &quot;Trợ lý AI&quot;.</span>
                  <span
                    className={cn(
                      "tabular-nums",
                      displayNameRunes > ASSISTANT_PROFILE_LIMITS.displayNameMax &&
                        "font-medium text-destructive"
                    )}
                  >
                    {formatInt(displayNameRunes)}/{ASSISTANT_PROFILE_LIMITS.displayNameMax}
                  </span>
                </div>
                {fieldErrors.display_name ? (
                  <FieldError>{fieldErrors.display_name}</FieldError>
                ) : null}
              </Field>

              <Field
                data-field-path="greeting"
                data-invalid={Boolean(fieldErrors.greeting) || undefined}
              >
                <FieldLabel htmlFor="assistant-greeting">Lời chào mở đầu</FieldLabel>
                <Textarea
                  id="assistant-greeting"
                  rows={3}
                  value={form.greeting}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, greeting: e.target.value }));
                    clearFieldError("greeting");
                  }}
                  placeholder="Ví dụ: Chào bạn. Cửa hàng hỗ trợ tìm sản phẩm, xem bảng kích cỡ và kiểm tra đơn hàng."
                  aria-invalid={Boolean(fieldErrors.greeting)}
                  className="bg-card"
                />
                <div className="flex justify-end text-xs text-muted-foreground">
                  <span
                    className={cn(
                      "tabular-nums",
                      greetingRunes > ASSISTANT_PROFILE_LIMITS.greetingMax &&
                        "font-medium text-destructive"
                    )}
                  >
                    {formatInt(greetingRunes)}/{ASSISTANT_PROFILE_LIMITS.greetingMax}
                  </span>
                </div>
                {fieldErrors.greeting ? <FieldError>{fieldErrors.greeting}</FieldError> : null}
              </Field>

              <Field data-field-path="tone" data-invalid={Boolean(fieldErrors.tone) || undefined}>
                <FieldLabel>Giọng điệu</FieldLabel>
                <RadioGroup
                  value={form.tone}
                  onValueChange={(value) => {
                    if (value === "formal" || value === "friendly") {
                      setForm((prev) => ({ ...prev, tone: value as AssistantTone }));
                      clearFieldError("tone");
                    }
                  }}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                >
                  {ASSISTANT_TONE_OPTIONS.map((option) => {
                    const selected = form.tone === option.value;
                    const radioId = `assistant-tone-${option.value}`;
                    return (
                      <Label
                        key={option.value}
                        htmlFor={radioId}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-md border p-3.5 font-normal transition-colors",
                          selected
                            ? "border-brand bg-secondary/40"
                            : "border-border bg-card hover:bg-muted/40"
                        )}
                      >
                        <RadioGroupItem
                          id={radioId}
                          value={option.value}
                          className="mt-0.5 shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm font-semibold text-foreground">
                            {option.label}
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            Ví dụ: &quot;{option.example}&quot;
                          </p>
                        </div>
                      </Label>
                    );
                  })}
                </RadioGroup>
                {fieldErrors.tone ? <FieldError>{fieldErrors.tone}</FieldError> : null}
              </Field>

              <Separator />

              <div className="space-y-3" data-field-path="starter_prompts">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-foreground">Câu hỏi gợi ý</div>
                    <p className="text-xs text-muted-foreground">
                      Tối đa {ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount} câu hiển thị trên
                      trang chủ website để khách hàng chọn nhanh.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral" className="tabular-nums">
                      {form.starter_prompts.length}/
                      {ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount}
                    </Badge>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        form.starter_prompts.length >=
                        ASSISTANT_PROFILE_LIMITS.starterPromptsMaxCount
                      }
                      onClick={handleAddStarterPrompt}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>Thêm câu gợi ý</span>
                    </Button>
                  </div>
                </div>

                {fieldErrors.starter_prompts ? (
                  <FieldError>{fieldErrors.starter_prompts}</FieldError>
                ) : null}

                {form.starter_prompts.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                    Chưa có câu hỏi gợi ý riêng. Trợ lý đang dùng bộ câu gợi ý mặc định theo trang.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {form.starter_prompts.map((prompt, idx) => {
                      const path = `starter_prompts[${idx}]`;
                      const runeLen = countRunes(prompt.trim());
                      const errMsg = fieldErrors[path];
                      return (
                        <div key={path} data-field-path={path} className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <Input
                              value={prompt}
                              onChange={(e) => handleUpdateStarterPrompt(idx, e.target.value)}
                              placeholder="Ví dụ: Bảng kích cỡ áo thun"
                              aria-label={`Câu hỏi gợi ý số ${idx + 1}`}
                              aria-invalid={Boolean(errMsg)}
                              className="min-h-10 flex-1 bg-card"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleRemoveStarterPrompt(idx)}
                              aria-label={`Xóa câu hỏi gợi ý số ${idx + 1}`}
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              {errMsg ? <FieldError>{errMsg}</FieldError> : null}
                            </div>
                            <span
                              className={cn(
                                "shrink-0 text-muted-foreground tabular-nums",
                                runeLen > ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes &&
                                  "font-medium text-destructive"
                              )}
                            >
                              {formatInt(runeLen)}/{ASSISTANT_PROFILE_LIMITS.starterPromptMaxRunes}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* 3. Câu hỏi thường gặp */}
          <Card aria-labelledby="assistant-knowledge-heading" data-field-path="knowledge">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle id="assistant-knowledge-heading">Câu hỏi thường gặp</CardTitle>
                <Badge variant="neutral" className="tabular-nums">
                  {formatInt(form.knowledge.length)}/{ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount}
                </Badge>
              </div>
              <CardDescription>
                Thông tin riêng của cửa hàng về giao hàng, đổi trả hoặc bảng kích cỡ để trợ lý trả
                lời đúng khi khách hàng hỏi.
              </CardDescription>
              <CardAction>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={form.knowledge.length >= ASSISTANT_PROFILE_LIMITS.knowledgeMaxCount}
                  onClick={handleAddKnowledgeItem}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Thêm câu hỏi</span>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              {savedProfile.knowledge_disabled_by_admin ? (
                <Alert variant="destructive">
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  <AlertTitle>Nội dung riêng đang tạm khóa</AlertTitle>
                  <AlertDescription>
                    Quản trị nền tảng đã tạm khóa nội dung riêng của trợ lý ở cửa hàng này.
                  </AlertDescription>
                </Alert>
              ) : null}

              {fieldErrors.knowledge ? <FieldError>{fieldErrors.knowledge}</FieldError> : null}

              {form.knowledge.length === 0 ? (
                <div className="flex flex-col items-start justify-between gap-3 rounded-md border border-dashed border-border bg-muted/30 p-4 sm:flex-row sm:items-center">
                  <p className="text-sm text-muted-foreground">
                    Chưa có câu hỏi thường gặp nào. Thêm thông tin thường gặp để trợ lý trả lời
                    khách hàng chính xác hơn.
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleAddKnowledgeItem}
                    className="shrink-0"
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Thêm câu hỏi</span>
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {form.knowledge.map((item, idx) => {
                    const qPath = `knowledge[${idx}].question`;
                    const aPath = `knowledge[${idx}].answer`;
                    const cPath = `knowledge[${idx}].category`;
                    const qRunes = countRunes(item.question.trim());
                    const aRunes = countRunes(item.answer.trim());
                    return (
                      <div
                        key={item.localKey}
                        data-field-path={`knowledge[${idx}]`}
                        className="space-y-3 rounded-md border border-border bg-muted/30 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                              Mục #{idx + 1}
                            </span>
                            <div data-field-path={cPath}>
                              <Select
                                value={item.category}
                                onValueChange={(value) =>
                                  handleUpdateKnowledgeItem(idx, {
                                    category: value as KnowledgeCategory,
                                  })
                                }
                              >
                                <SelectTrigger
                                  size="sm"
                                  aria-label={`Nhóm câu hỏi mục ${idx + 1}`}
                                  className="bg-card"
                                >
                                  <SelectValue placeholder="Chọn nhóm" />
                                </SelectTrigger>
                                <SelectContent>
                                  {KNOWLEDGE_CATEGORY_OPTIONS.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-muted-foreground">
                                {item.enabled ? "Đang dùng" : "Tạm tắt"}
                              </span>
                              <Switch
                                checked={item.enabled}
                                onCheckedChange={(checked) =>
                                  handleUpdateKnowledgeItem(idx, { enabled: checked })
                                }
                                aria-label={`Bật hoặc tắt câu hỏi thường gặp mục ${idx + 1}`}
                              />
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => handleRemoveKnowledgeItem(idx)}
                              aria-label={`Xóa câu hỏi thường gặp mục ${idx + 1}`}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        {fieldErrors[cPath] ? <FieldError>{fieldErrors[cPath]}</FieldError> : null}

                        <Field
                          data-field-path={qPath}
                          data-invalid={Boolean(fieldErrors[qPath]) || undefined}
                        >
                          <FieldLabel htmlFor={`faq-q-${item.localKey}`}>Câu hỏi</FieldLabel>
                          <Input
                            id={`faq-q-${item.localKey}`}
                            ref={(el) => {
                              if (el) faqQuestionRefs.current.set(item.localKey, el);
                              else faqQuestionRefs.current.delete(item.localKey);
                            }}
                            value={item.question}
                            onChange={(e) =>
                              handleUpdateKnowledgeItem(idx, { question: e.target.value })
                            }
                            placeholder="Ví dụ: Có đổi kích cỡ tận nhà không?"
                            aria-invalid={Boolean(fieldErrors[qPath])}
                            className="bg-card"
                          />
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              {fieldErrors[qPath] ? (
                                <FieldError>{fieldErrors[qPath]}</FieldError>
                              ) : null}
                            </div>
                            <span
                              className={cn(
                                "shrink-0 text-muted-foreground tabular-nums",
                                qRunes > ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes &&
                                  "font-medium text-destructive"
                              )}
                            >
                              {formatInt(qRunes)}/
                              {ASSISTANT_PROFILE_LIMITS.knowledgeQuestionMaxRunes}
                            </span>
                          </div>
                        </Field>

                        <Field
                          data-field-path={aPath}
                          data-invalid={Boolean(fieldErrors[aPath]) || undefined}
                        >
                          <FieldLabel htmlFor={`faq-a-${item.localKey}`}>Câu trả lời</FieldLabel>
                          <Textarea
                            id={`faq-a-${item.localKey}`}
                            rows={3}
                            value={item.answer}
                            onChange={(e) =>
                              handleUpdateKnowledgeItem(idx, { answer: e.target.value })
                            }
                            placeholder="Viết thông tin rõ ràng cho khách hàng."
                            aria-invalid={Boolean(fieldErrors[aPath])}
                            className="bg-card"
                          />
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              {fieldErrors[aPath] ? (
                                <FieldError>{fieldErrors[aPath]}</FieldError>
                              ) : null}
                            </div>
                            <span
                              className={cn(
                                "shrink-0 text-muted-foreground tabular-nums",
                                aRunes > ASSISTANT_PROFILE_LIMITS.knowledgeAnswerMaxRunes &&
                                  "font-medium text-destructive"
                              )}
                            >
                              {formatInt(aRunes)}/
                              {formatInt(ASSISTANT_PROFILE_LIMITS.knowledgeAnswerMaxRunes)}
                            </span>
                          </div>
                        </Field>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4. Khi nào chuyển cho nhân viên cửa hàng + Giờ làm việc */}
          <Card aria-labelledby="assistant-handoff-heading">
            <CardHeader>
              <CardTitle id="assistant-handoff-heading">
                Khi nào chuyển cho nhân viên cửa hàng
              </CardTitle>
              <CardDescription>
                Khách hàng yêu cầu gặp nhân viên cửa hàng sẽ luôn được chuyển.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-3" data-field-path="handoff_preset_topics">
                <div className="text-sm font-medium text-foreground">
                  Chủ đề luôn chuyển cho nhân viên cửa hàng
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {HANDOFF_PRESET_TOPIC_OPTIONS.map((topic) => {
                    const checked = form.handoff_preset_topics.includes(topic.value);
                    const id = `handoff-preset-${topic.value}`;
                    return (
                      <Label
                        key={topic.value}
                        htmlFor={id}
                        className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-border bg-card px-3 py-2 text-sm font-normal hover:bg-muted/40"
                      >
                        <Checkbox
                          id={id}
                          checked={checked}
                          onCheckedChange={(val) =>
                            handleTogglePresetTopic(topic.value, val === true)
                          }
                        />
                        <span>{topic.label}</span>
                      </Label>
                    );
                  })}
                </div>
                {fieldErrors.handoff_preset_topics ? (
                  <FieldError>{fieldErrors.handoff_preset_topics}</FieldError>
                ) : null}
              </div>

              <div className="space-y-3" data-field-path="handoff_custom_topics">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-foreground">Chủ đề tự đặt</div>
                    <p className="text-xs text-muted-foreground">
                      Thêm tối đa {ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount} tình huống
                      riêng cần nhân viên cửa hàng trực tiếp hỗ trợ.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral" className="tabular-nums">
                      {form.handoff_custom_topics.length}/
                      {ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount}
                    </Badge>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        form.handoff_custom_topics.length >=
                        ASSISTANT_PROFILE_LIMITS.handoffCustomTopicsMaxCount
                      }
                      onClick={handleAddCustomTopic}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>Thêm chủ đề</span>
                    </Button>
                  </div>
                </div>

                {fieldErrors.handoff_custom_topics ? (
                  <FieldError>{fieldErrors.handoff_custom_topics}</FieldError>
                ) : null}

                {form.handoff_custom_topics.length > 0 ? (
                  <div className="space-y-3">
                    {form.handoff_custom_topics.map((topic, idx) => {
                      const path = `handoff_custom_topics[${idx}]`;
                      const runeLen = countRunes(topic.trim());
                      const errMsg = fieldErrors[path];
                      return (
                        <div key={path} data-field-path={path} className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <Input
                              value={topic}
                              onChange={(e) => handleUpdateCustomTopic(idx, e.target.value)}
                              placeholder="Ví dụ: Hóa đơn cho doanh nghiệp"
                              aria-label={`Chủ đề chuyển cho nhân viên cửa hàng số ${idx + 1}`}
                              aria-invalid={Boolean(errMsg)}
                              className="min-h-10 flex-1 bg-card"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleRemoveCustomTopic(idx)}
                              aria-label={`Xóa chủ đề chuyển cho nhân viên cửa hàng số ${idx + 1}`}
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              {errMsg ? <FieldError>{errMsg}</FieldError> : null}
                            </div>
                            <span
                              className={cn(
                                "shrink-0 text-muted-foreground tabular-nums",
                                runeLen > ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes &&
                                  "font-medium text-destructive"
                              )}
                            >
                              {formatInt(runeLen)}/
                              {ASSISTANT_PROFILE_LIMITS.handoffCustomTopicMaxRunes}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              <Separator />

              {/* Giờ làm việc */}
              <div className="space-y-4" data-field-path="work_hours">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Giờ làm việc</h3>
                  <p className="text-xs text-muted-foreground">
                    Dùng chung với cài đặt Tin nhắn của cửa hàng (giờ Việt Nam).
                  </p>
                </div>

                {workHoursUnavailable ? (
                  <Alert>
                    <Info className="size-4" aria-hidden="true" />
                    <AlertDescription>
                      Chưa tải được giờ làm việc từ mục Tin nhắn. Vẫn có thể lưu cài đặt trợ lý. Vui
                      lòng tải lại trang để thử lại.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <RadioGroup
                      value={workHoursMode}
                      onValueChange={(val) => {
                        if (val === "all_day" || val === "custom") {
                          handleWorkHoursModeChange(val);
                        }
                      }}
                      className="space-y-2.5"
                    >
                      <Label
                        htmlFor="work-hours-all-day"
                        className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-normal"
                      >
                        <RadioGroupItem id="work-hours-all-day" value="all_day" />
                        <span>Cả ngày (00:00 – 24:00)</span>
                      </Label>

                      <div className="space-y-2.5">
                        <Label
                          htmlFor="work-hours-custom"
                          className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-normal"
                        >
                          <RadioGroupItem id="work-hours-custom" value="custom" />
                          <span>Theo khung giờ</span>
                        </Label>

                        {workHoursMode === "custom" ? (
                          <div className="flex flex-wrap items-center gap-2 pl-6">
                            <span className="text-sm text-muted-foreground">Từ</span>
                            <div data-field-path="work_start_hour">
                              <Select
                                value={String(workHours.work_start_hour)}
                                onValueChange={(val) => {
                                  setWorkHours((prev) => ({
                                    ...prev,
                                    work_start_hour: Number(val),
                                  }));
                                  clearFieldError("work_hours");
                                  clearFieldError("work_start_hour");
                                }}
                              >
                                <SelectTrigger
                                  aria-label="Giờ bắt đầu làm việc"
                                  className="min-h-10 w-28 bg-card tabular-nums md:min-h-9"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {HOURS_0_23.map((h) => (
                                    <SelectItem key={h} value={String(h)}>
                                      {formatHourLabel(h)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <span className="text-sm text-muted-foreground">đến</span>
                            <div data-field-path="work_end_hour">
                              <Select
                                value={String(workHours.work_end_hour)}
                                onValueChange={(val) => {
                                  setWorkHours((prev) => ({
                                    ...prev,
                                    work_end_hour: Number(val),
                                  }));
                                  clearFieldError("work_hours");
                                  clearFieldError("work_end_hour");
                                }}
                              >
                                <SelectTrigger
                                  aria-label="Giờ kết thúc làm việc"
                                  className="min-h-10 w-28 bg-card tabular-nums md:min-h-9"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {HOURS_0_23.map((h) => (
                                    <SelectItem key={h} value={String(h)}>
                                      {formatHourLabel(h)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            {workHours.work_start_hour === workHours.work_end_hour ? (
                              <span className="text-xs text-muted-foreground">
                                (Bắt đầu bằng kết thúc được tính là cả ngày)
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </RadioGroup>

                    {fieldErrors.work_hours ? (
                      <FieldError>{fieldErrors.work_hours}</FieldError>
                    ) : null}

                    <div className="flex min-h-11 items-center justify-between gap-4 pt-1">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">Gửi tin ngoài giờ</div>
                        <div className="text-xs text-muted-foreground">
                          Tự động gửi thông báo khi khách hàng nhắn tin ngoài khung giờ làm việc.
                        </div>
                      </div>
                      <Switch
                        checked={workHours.offline_enabled}
                        onCheckedChange={(checked) => {
                          setWorkHours((prev) => ({ ...prev, offline_enabled: checked }));
                          clearFieldError("offline_message");
                        }}
                        aria-label="Bật hoặc tắt gửi tin ngoài giờ"
                      />
                    </div>

                    <Field
                      data-field-path="offline_message"
                      data-invalid={Boolean(fieldErrors.offline_message) || undefined}
                    >
                      <FieldLabel htmlFor="assistant-offline-message">
                        Nội dung tin ngoài giờ
                      </FieldLabel>
                      <Textarea
                        id="assistant-offline-message"
                        rows={3}
                        value={workHours.offline_message}
                        onChange={(e) => {
                          setWorkHours((prev) => ({ ...prev, offline_message: e.target.value }));
                          clearFieldError("offline_message");
                        }}
                        placeholder="Ví dụ: Hiện đang ngoài giờ làm việc. Cửa hàng đã nhận tin nhắn và sẽ phản hồi sớm nhất."
                        aria-invalid={Boolean(fieldErrors.offline_message)}
                        className="bg-card"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          {workHours.offline_enabled
                            ? "Bắt buộc nhập khi bật gửi tin ngoài giờ."
                            : "Tùy chọn khi đang tắt gửi tin ngoài giờ."}
                        </span>
                        <span
                          className={cn(
                            "tabular-nums",
                            offlineMessageRunes > ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes &&
                              "font-medium text-destructive"
                          )}
                        >
                          {formatInt(offlineMessageRunes)}/
                          {ASSISTANT_PROFILE_LIMITS.offlineMessageMaxRunes}
                        </span>
                      </div>
                      {fieldErrors.offline_message ? (
                        <FieldError>{fieldErrors.offline_message}</FieldError>
                      ) : null}
                    </Field>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {/* 5. Gợi ý trả lời khi bạn nhắn tin với khách */}
          <Card aria-labelledby="assistant-suggest-reply-heading">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle id="assistant-suggest-reply-heading">
                  Gợi ý trả lời khi nhắn tin với khách hàng
                </CardTitle>
                <StatusBadge tone={suggestEnabled ? "success" : "neutral"}>
                  {suggestEnabled ? "Đang bật" : "Đang tắt"}
                </StatusBadge>
              </div>
              <CardDescription>
                Hiển thị phương án trả lời nhanh trong mục Tin nhắn dựa trên câu hỏi thường gặp và
                giọng điệu đã cài đặt.
              </CardDescription>
              <CardAction>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={suggestLoading}
                  onClick={() => void loadSuggestReplyData()}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  <span>{suggestLoading ? "Đang tải..." : "Tải lại"}</span>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              {suggestUnavailable ? (
                <Alert>
                  <Info className="size-4" aria-hidden="true" />
                  <AlertDescription>
                    Dịch vụ gợi ý trả lời AI hiện chưa phản hồi. Vui lòng thử lại sau.
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="flex min-h-11 items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">
                    Bật gợi ý trả lời AI trong mục Tin nhắn
                  </div>
                  <FieldDescription className="text-xs">
                    Thay đổi có hiệu lực ngay, không cần chọn Lưu thay đổi.
                  </FieldDescription>
                </div>
                <Switch
                  checked={suggestEnabled}
                  disabled={suggestLoading || suggestSaving || suggestUnavailable}
                  onCheckedChange={(checked) => void handleToggleSuggestReply(checked)}
                  aria-label="Bật hoặc tắt gợi ý trả lời AI khi nhắn tin với khách hàng"
                />
              </div>

              {suggestError ? <FieldError>{suggestError}</FieldError> : null}

              <Separator />

              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-foreground">
                      Tỷ lệ chọn dùng (30 ngày)
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Tính trên lượt chọn nguyên văn và chỉnh sửa rồi gửi.
                    </div>
                  </div>
                  {suggestStats ? (
                    <div className="text-right tabular-nums">
                      <div className="text-xl font-semibold text-foreground">
                        {formatAdoptionRatePct(suggestStats.adoption_rate_pct)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatInt(suggestStats.total_suggestions)} lượt gợi ý
                      </div>
                    </div>
                  ) : null}
                </div>

                {suggestLoading ? (
                  <div className="grid grid-cols-3 gap-2">
                    <Skeleton className="h-14 w-full rounded-md" />
                    <Skeleton className="h-14 w-full rounded-md" />
                    <Skeleton className="h-14 w-full rounded-md" />
                  </div>
                ) : suggestStatsError ? (
                  <p className="text-xs text-muted-foreground">{suggestStatsError}</p>
                ) : suggestStats ? (
                  suggestStats.total_suggestions === 0 ? (
                    <p className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                      Chưa có lượt gợi ý trả lời AI nào trong 30 ngày gần nhất.
                    </p>
                  ) : (
                    <dl className="grid grid-cols-3 gap-2 text-center tabular-nums">
                      <div className="rounded-md border border-border bg-muted/40 p-2.5">
                        <dt className="text-xs text-muted-foreground">Dùng nguyên văn</dt>
                        <dd className="mt-0.5 text-sm font-semibold text-foreground">
                          {formatInt(suggestStats.accepted_count)}
                        </dd>
                      </div>
                      <div className="rounded-md border border-border bg-muted/40 p-2.5">
                        <dt className="text-xs text-muted-foreground">Chỉnh sửa rồi gửi</dt>
                        <dd className="mt-0.5 text-sm font-semibold text-foreground">
                          {formatInt(suggestStats.edited_count)}
                        </dd>
                      </div>
                      <div className="rounded-md border border-border bg-muted/40 p-2.5">
                        <dt className="text-xs text-muted-foreground">Bỏ qua</dt>
                        <dd className="mt-0.5 text-sm font-semibold text-foreground">
                          {formatInt(suggestStats.dismissed_count)}
                        </dd>
                      </div>
                    </dl>
                  )
                ) : null}
              </div>
            </CardContent>
            <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              {suggestUpdatedAt ? (
                <span className="tabular-nums">
                  Cập nhật lúc {formatDateTimeVi(suggestUpdatedAt)}
                </span>
              ) : (
                <span>Áp dụng ngay trong mục Tin nhắn của cửa hàng</span>
              )}
              <Link href="/seller/chat" className="text-sm font-medium text-brand hover:underline">
                Mở Tin nhắn
              </Link>
            </CardFooter>
          </Card>
        </div>

        {/* Right column at 1440px, bottom section at 390px: 6. Hỏi thử */}
        <aside aria-labelledby="assistant-preview-heading" className="min-w-0 xl:sticky xl:top-20">
          <Card>
            <CardHeader>
              <CardTitle id="assistant-preview-heading">Hỏi thử</CardTitle>
              <CardDescription>
                Hỏi thử dùng cài đặt đã lưu. Không tạo phiếu hỗ trợ thật và không tính vào số liệu.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {isDirty ? (
                <Alert>
                  <Info className="size-4" aria-hidden="true" />
                  <AlertDescription>Lưu để hỏi thử với cài đặt mới.</AlertDescription>
                </Alert>
              ) : null}

              {shopId ? (
                <div className="min-w-0">
                  <SiteAssistantWidget
                    key={previewKey}
                    mode="preview"
                    shopId={shopId}
                    brandName={brandName}
                    previewSiteUrl={previewSiteUrl}
                  />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Cửa hàng chưa sẵn sàng để chạy thử trợ lý.
                </p>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      {/* Bottom sticky save bar */}
      {isDirty ? (
        <div
          role="region"
          aria-label="Thanh lưu thay đổi cài đặt Trợ lý AI"
          className="sticky bottom-16 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-topbar px-4 py-3 text-sm text-white shadow-overlay md:bottom-4"
        >
          <div className="flex min-w-0 items-center gap-2 text-topbar-foreground">
            <AlertCircle className="size-4 shrink-0 text-white" aria-hidden="true" />
            <span className="truncate font-medium text-white">Có thay đổi chưa lưu</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => setConfirmingDiscard(true)}
              className="min-h-10 text-topbar-foreground hover:bg-white/10 hover:text-white md:min-h-8"
            >
              Hủy
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-10 bg-card text-topbar shadow-none hover:bg-card/90 md:min-h-8"
            >
              {saving ? "Đang lưu..." : "Lưu thay đổi"}
            </Button>
          </div>
          <DiscardDialog
            open={confirmingDiscard}
            onOpenChange={setConfirmingDiscard}
            description="Các thay đổi chưa được lưu trong cài đặt Trợ lý AI sẽ bị mất."
            onDiscard={handleDiscard}
          />
        </div>
      ) : null}
    </div>
  );
}
