"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Laptop,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
} from "lucide-react";
import { ApiError, api } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type {
  GatewayListSessionsResponse,
  GatewayRequestEmailOTPResponse,
  GatewayRevokeSessionResponse,
  GatewayUserSession,
} from "@/lib/gateway-types";
import type { SessionUser } from "@/components/SessionProvider";
import { StatusBadge } from "@/components/app/StatusBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { EMAIL_CHANGED_NOTICE } from "./accountTypes";
import {
  maskSessionIp,
  parseUserAgentSummary,
  sortUserSessions,
  validateNewEmailInput,
} from "./accountSecurityHelpers";

/** The current session comes first, then the most recent ones; the rest open on request. */
const SESSIONS_SHOWN = 4;

export interface AccountSecuritySectionsProps {
  currentEmail: string;
  onEmailUpdated: (nextEmail: string, updatedUser?: SessionUser | null) => void;
  onLogoutCurrent: () => Promise<void>;
  showToast: (message: string) => void;
}

function SecuritySettingsRow({
  id,
  title,
  description,
  badge,
  children,
}: {
  id: string;
  title: string;
  description: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="grid scroll-mt-24 grid-cols-1 gap-4 md:grid-cols-12 md:items-start"
    >
      <div className="space-y-1.5 md:col-span-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={`${id}-title`} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          {badge}
        </div>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0 md:col-span-8">{children}</div>
    </section>
  );
}

export function AccountSecuritySections({
  currentEmail,
  onEmailUpdated,
  onLogoutCurrent,
  showToast,
}: AccountSecuritySectionsProps) {
  // --- Change Email with OTP (UC-B19) ---
  const [newEmailInput, setNewEmailInput] = useState("");
  const [currentPasswordForEmail, setCurrentPasswordForEmail] = useState("");
  const [emailOtpCode, setEmailOtpCode] = useState("");
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [sendingEmailOtp, setSendingEmailOtp] = useState(false);
  const [verifyingEmailOtp, setVerifyingEmailOtp] = useState(false);
  const [emailCooldownSec, setEmailCooldownSec] = useState(0);
  const [emailExpiresSec, setEmailExpiresSec] = useState(0);
  const [emailFeedback, setEmailFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (emailCooldownSec <= 0 && emailExpiresSec <= 0) return;
    const timer = window.setInterval(() => {
      setEmailCooldownSec((v) => (v > 0 ? v - 1 : 0));
      setEmailExpiresSec((v) => (v > 0 ? v - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [emailCooldownSec, emailExpiresSec]);

  const handleRequestEmailOtp = async () => {
    const validated = validateNewEmailInput(newEmailInput, currentEmail);
    if (!validated.ok) {
      setEmailFeedback({ ok: false, message: validated.message });
      return;
    }
    if (!currentPasswordForEmail) {
      setEmailFeedback({ ok: false, message: "Vui lòng nhập mật khẩu hiện tại để xác minh." });
      return;
    }

    setSendingEmailOtp(true);
    setEmailFeedback(null);
    try {
      const res = await api<GatewayRequestEmailOTPResponse>("/api/users/me/email/otp", {
        method: "POST",
        body: { new_email: validated.email, current_password: currentPasswordForEmail },
      });
      setNewEmailInput(validated.email);
      setEmailOtpSent(true);
      setEmailOtpCode("");
      setEmailCooldownSec(res.retry_after_seconds || 60);
      setEmailExpiresSec(res.expires_in_seconds || 300);
      setEmailFeedback({
        ok: true,
        message: `Đã gửi mã OTP 6 chữ số tới ${res.email_masked || validated.email}. Vui lòng kiểm tra hộp thư.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể gửi mã OTP lúc này. Vui lòng thử lại sau.";
      setEmailFeedback({ ok: false, message: msg });
    } finally {
      setSendingEmailOtp(false);
    }
  };

  const handleVerifyEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const validated = validateNewEmailInput(newEmailInput, currentEmail);
    if (!validated.ok) {
      setEmailFeedback({ ok: false, message: validated.message });
      return;
    }
    const cleanOtp = emailOtpCode.replace(/\D/g, "").slice(0, 6);
    if (cleanOtp.length !== 6) {
      setEmailFeedback({ ok: false, message: "Vui lòng nhập đủ 6 chữ số mã OTP." });
      return;
    }

    setVerifyingEmailOtp(true);
    setEmailFeedback(null);
    let navigating = false;
    try {
      const res = await api<{
        verified?: boolean;
        reauth_required?: boolean;
        user?: SessionUser | null;
      }>("/api/users/me/email/verify", {
        method: "POST",
        body: { new_email: validated.email, otp: cleanOtp },
      });
      const nextEmail = res.user?.email || validated.email;
      setNewEmailInput("");
      setCurrentPasswordForEmail("");
      setEmailOtpCode("");
      setEmailOtpSent(false);
      setEmailCooldownSec(0);
      setEmailExpiresSec(0);
      setEmailFeedback({
        ok: true,
        message: EMAIL_CHANGED_NOTICE,
      });
      showToast(EMAIL_CHANGED_NOTICE);
      navigating = true;
      onEmailUpdated(nextEmail, res.user ?? null);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Mã OTP không chính xác hoặc đã hết hạn. Vui lòng thử lại.";
      setEmailFeedback({ ok: false, message: msg });
    } finally {
      if (!navigating) {
        setVerifyingEmailOtp(false);
      }
    }
  };

  // --- Active Sessions / Remote Logout (UC-B19) ---
  const [sessions, setSessions] = useState<GatewayUserSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    setSessionsError(null);
    try {
      const res = await api<GatewayListSessionsResponse>("/api/users/me/sessions");
      setSessions(res.sessions ?? []);
    } catch (err) {
      setSessionsError(
        err instanceof ApiError ? err.message : "Không thể tải danh sách thiết bị đang đăng nhập."
      );
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const sortedSessions = useMemo(() => sortUserSessions(sessions), [sessions]);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const hiddenSessions = showAllSessions ? 0 : Math.max(0, sortedSessions.length - SESSIONS_SHOWN);
  const otherSessionsCount = useMemo(
    () => sortedSessions.filter((s) => !s.is_current).length,
    [sortedSessions]
  );

  const handleRevokeSession = async (session: GatewayUserSession) => {
    setRevokingId(session.session_id);
    setSessionsError(null);
    try {
      const res = await api<GatewayRevokeSessionResponse>(
        `/api/users/me/sessions/${encodeURIComponent(session.session_id)}`,
        { method: "DELETE" }
      );
      if (session.is_current || res.revoked_current) {
        await onLogoutCurrent();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.session_id !== session.session_id));
      showToast("Đã đăng xuất thiết bị khỏi tài khoản.");
    } catch (err) {
      setSessionsError(
        err instanceof ApiError ? err.message : "Không thể đăng xuất thiết bị này lúc này."
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setRevokingOthers(true);
    setSessionsError(null);
    try {
      const res = await api<GatewayRevokeSessionResponse>("/api/users/me/sessions/revoke-others", {
        method: "POST",
      });
      setSessions((prev) => prev.filter((item) => item.is_current));
      showToast(
        res.revoked_count > 0
          ? `Đã đăng xuất ${res.revoked_count} thiết bị khác.`
          : "Không còn thiết bị nào khác đang đăng nhập."
      );
    } catch (err) {
      setSessionsError(
        err instanceof ApiError ? err.message : "Không thể đăng xuất các thiết bị khác."
      );
    } finally {
      setRevokingOthers(false);
    }
  };

  return (
    <>
      <Separator />

      <SecuritySettingsRow
        id="change-email"
        title="Đổi địa chỉ email"
        description="Cập nhật email đăng nhập và nhận thông báo bằng mã xác thực OTP gửi tới địa chỉ email mới."
        badge={
          <StatusBadge tone="info" icon={Mail}>
            Xác thực OTP
          </StatusBadge>
        }
      >
        <Card className="border border-border">
          <CardContent className="space-y-4">
            <p className="text-sm leading-5 text-muted-foreground">
              Email hiện tại: <strong className="text-foreground">{currentEmail}</strong>
            </p>

            <form method="post" onSubmit={handleVerifyEmailOtp} noValidate className="space-y-4">
              <Field>
                <FieldLabel htmlFor="acc-email-current-password">Mật khẩu hiện tại</FieldLabel>
                <Input
                  id="acc-email-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPasswordForEmail}
                  onChange={(e) => setCurrentPasswordForEmail(e.target.value)}
                  placeholder="Nhập mật khẩu hiện tại để xác minh"
                  disabled={sendingEmailOtp || verifyingEmailOtp}
                  className="h-10 bg-background"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="acc-new-email">Địa chỉ email mới</FieldLabel>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="acc-new-email"
                    type="email"
                    autoComplete="email"
                    value={newEmailInput}
                    onChange={(e) => setNewEmailInput(e.target.value)}
                    placeholder="email-moi@example.com"
                    disabled={sendingEmailOtp || verifyingEmailOtp}
                    className="h-10 bg-background"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={sendingEmailOtp || emailCooldownSec > 0 || verifyingEmailOtp}
                    onClick={() => void handleRequestEmailOtp()}
                    className="min-h-10 shrink-0"
                  >
                    {sendingEmailOtp
                      ? "Đang gửi..."
                      : emailCooldownSec > 0
                        ? `Gửi lại (${emailCooldownSec} giây)`
                        : "Gửi mã OTP"}
                  </Button>
                </div>
              </Field>

              {emailOtpSent && (
                <Field>
                  <FieldLabel htmlFor="acc-email-otp-code">
                    Mã OTP 6 chữ số
                    {emailExpiresSec > 0 && (
                      <span className="font-normal text-muted-foreground tabular-nums">
                        {" "}
                        (còn {emailExpiresSec} giây)
                      </span>
                    )}
                  </FieldLabel>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="acc-email-otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={emailOtpCode}
                      onChange={(e) =>
                        setEmailOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                      }
                      placeholder="Nhập 6 chữ số"
                      disabled={verifyingEmailOtp}
                      className="h-10 bg-background tabular-nums"
                    />
                    <Button
                      type="submit"
                      disabled={verifyingEmailOtp}
                      className="min-h-10 shrink-0"
                    >
                      {verifyingEmailOtp ? "Đang xác nhận..." : "Xác nhận đổi email"}
                    </Button>
                  </div>
                </Field>
              )}
            </form>

            {emailFeedback && (
              <Alert variant={emailFeedback.ok ? "default" : "destructive"}>
                <AlertDescription>{emailFeedback.message}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </SecuritySettingsRow>

      <Separator />

      <SecuritySettingsRow
        id="active-sessions"
        title="Thiết bị đang đăng nhập"
        description="Kiểm soát các phiên đăng nhập đang hoạt động và đăng xuất từ xa nếu phát hiện thiết bị lạ."
        badge={
          !loadingSessions ? (
            <StatusBadge tone="neutral">{sortedSessions.length} phiên</StatusBadge>
          ) : undefined
        }
      >
        <Card className="border border-border">
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                Phiên sẽ tự động hết hạn sau 7 ngày không sử dụng.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSessions()}
                  disabled={loadingSessions || revokingOthers}
                >
                  <RefreshCw
                    className={`size-3.5 ${loadingSessions ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>Làm mới</span>
                </Button>
                {otherSessionsCount > 0 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={revokingOthers || loadingSessions}
                    onClick={() => void handleRevokeOthers()}
                  >
                    {revokingOthers ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        <span>Đang đăng xuất...</span>
                      </>
                    ) : (
                      <>
                        <LogOut className="size-3.5" aria-hidden="true" />
                        <span>Đăng xuất {otherSessionsCount} thiết bị khác</span>
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {sessionsError && (
              <Alert variant="destructive">
                <AlertDescription>{sessionsError}</AlertDescription>
              </Alert>
            )}

            {loadingSessions ? (
              <div className="space-y-2.5" aria-busy="true">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : sortedSessions.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                Chưa ghi nhận phiên đăng nhập nào đang hoạt động.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {sortedSessions.slice(0, sortedSessions.length - hiddenSessions).map((session) => {
                  const ua = parseUserAgentSummary(session.user_agent);
                  const DeviceIcon =
                    ua.deviceType === "mobile"
                      ? Smartphone
                      : ua.deviceType === "tablet"
                        ? Tablet
                        : Laptop;
                  const isBusy = revokingId === session.session_id;
                  return (
                    <li
                      key={session.session_id}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <span
                          aria-hidden="true"
                          className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                        >
                          <DeviceIcon className="size-4" />
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-medium text-foreground">
                              {ua.label}
                            </p>
                            {session.is_current && (
                              <StatusBadge tone="success" icon={ShieldCheck}>
                                Thiết bị hiện tại
                              </StatusBadge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            IP: {maskSessionIp(session.ip_address)}
                            {session.last_used_at
                              ? ` · Hoạt động: ${formatDateTimeVi(session.last_used_at)}`
                              : session.created_at
                                ? ` · Đăng nhập: ${formatDateTimeVi(session.created_at)}`
                                : ""}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={session.is_current ? "ghost" : "outline"}
                        size="sm"
                        disabled={isBusy || revokingOthers}
                        onClick={() => void handleRevokeSession(session)}
                        className="shrink-0"
                      >
                        {isBusy ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <LogOut className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{session.is_current ? "Đăng xuất" : "Đăng xuất từ xa"}</span>
                      </Button>
                    </li>
                  );
                })}
                {hiddenSessions > 0 && (
                  <li className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="min-h-10 w-full"
                      onClick={() => setShowAllSessions(true)}
                    >
                      Xem thêm {hiddenSessions} phiên
                    </Button>
                  </li>
                )}
              </ul>
            )}
          </CardContent>
        </Card>
      </SecuritySettingsRow>
    </>
  );
}
