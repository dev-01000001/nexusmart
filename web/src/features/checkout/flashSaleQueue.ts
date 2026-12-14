// UC-B16 Flash Sale waiting-room queue & admission token helpers.
// Zero Next.js imports so Node unit tests run directly.

export const FLASH_ADMISSION_STORAGE_KEY = "nm_flash_admission_v1";

export const FLASH_SALE_NOT_ACTIVE_MESSAGE =
  "Chương trình Flash Sale chưa bắt đầu hoặc đã kết thúc.";

export const FLASH_SALE_ADMISSION_REQUIRED_MESSAGE =
  "Chương trình Flash Sale đang có lượng truy cập lớn. Vui lòng xếp hàng chờ lượt mua.";

export const FLASH_SALE_ADMISSION_INVALID_MESSAGE =
  "Lượt mua Flash Sale đã hết hạn hoặc không hợp lệ. Vui lòng xếp hàng lại.";

export const FLASH_SALE_QUEUE_FULL_MESSAGE =
  "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.";

export type FlashSaleQueueStatus = "NOT_IN_QUEUE" | "WAITING" | "ADMITTED" | "ENDED";

export interface FlashSaleQueueStatusDTO {
  flash_sale_id: string;
  status: FlashSaleQueueStatus;
  position: number;
  total_waiting: number;
  admission_token: string;
  admission_expires_at: string | null;
  retry_after_ms: number;
}

export interface StoredFlashAdmission {
  flashSaleId: string;
  token: string;
  expiresAtMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const VALID_QUEUE_STATUSES = new Set<FlashSaleQueueStatus>([
  "NOT_IN_QUEUE",
  "WAITING",
  "ADMITTED",
  "ENDED",
]);

function defaultSessionStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Storage unavailable in private mode or SSR
  }
  return null;
}

export function normalizeFlashSaleQueueResponse(
  raw: Record<string, unknown> | null | undefined,
  fallbackFlashSaleId: string
): FlashSaleQueueStatusDTO {
  const rawStatus = typeof raw?.status === "string" ? raw.status.trim().toUpperCase() : "";
  const status: FlashSaleQueueStatus = VALID_QUEUE_STATUSES.has(rawStatus as FlashSaleQueueStatus)
    ? (rawStatus as FlashSaleQueueStatus)
    : "NOT_IN_QUEUE";
  const posNum =
    typeof raw?.position === "number" && Number.isFinite(raw.position)
      ? Math.max(0, Math.trunc(raw.position))
      : 0;
  const totalNum =
    typeof raw?.total_waiting === "number" && Number.isFinite(raw.total_waiting)
      ? Math.max(0, Math.trunc(raw.total_waiting))
      : 0;
  const rawRetry =
    typeof raw?.retry_after_ms === "number" && Number.isFinite(raw.retry_after_ms)
      ? Math.trunc(raw.retry_after_ms)
      : 2000;
  const retryAfterMs = Math.max(1000, Math.min(15_000, rawRetry));
  const token = typeof raw?.admission_token === "string" ? raw.admission_token.trim() : "";
  const expiresAt =
    typeof raw?.admission_expires_at === "string" && raw.admission_expires_at.trim()
      ? raw.admission_expires_at.trim()
      : null;

  return {
    flash_sale_id:
      typeof raw?.flash_sale_id === "string" && raw.flash_sale_id.trim()
        ? raw.flash_sale_id.trim()
        : fallbackFlashSaleId,
    status,
    position: posNum,
    total_waiting: totalNum,
    admission_token: token,
    admission_expires_at: expiresAt,
    retry_after_ms: retryAfterMs,
  };
}

export function computeQueueRemainingSeconds(
  expiresAt: string | null | undefined,
  nowMs = Date.now()
): number {
  if (!expiresAt) return 0;
  const targetMs = Date.parse(expiresAt);
  if (!Number.isFinite(targetMs) || targetMs <= nowMs) return 0;
  return Math.ceil((targetMs - nowMs) / 1000);
}

export function parseRetryAfterSeconds(raw: string | null | undefined): number | null {
  const clean = (raw ?? "").trim();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    const secs = Number.parseInt(clean, 10);
    return Number.isFinite(secs) && secs > 0 ? Math.min(secs, 300) : null;
  }
  const dateMs = Date.parse(clean);
  if (Number.isFinite(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000);
    return diff > 0 ? Math.min(diff, 300) : null;
  }
  return null;
}

export function formatQueueRateLimitMessage(retryAfterSeconds?: number | null): string {
  if (
    typeof retryAfterSeconds === "number" &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
  ) {
    return `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${Math.ceil(retryAfterSeconds)} giây.`;
  }
  return "Bạn thao tác quá nhanh. Vui lòng đợi vài giây rồi thử lại.";
}

export type FlashSaleQueueErrorKind = "unauthenticated" | "queue_full" | "rate_limited" | "other";

export interface FlashSaleQueueClientErrorDecision {
  kind: FlashSaleQueueErrorKind;
  title: string;
  message: string;
  /** True only when the buyer is rate-limited on queue calls so auto-polling pauses for manual retry. */
  pausePolling: boolean;
  /** True when the UI should retain/set `queuePendingTarget` for manual poll retry. */
  keepPendingTarget: boolean;
}

/**
 * Classifies client errors from `POST` ("join") and `GET` ("poll") `/api/checkout/flash-sales/[id]/queue`:
 * - `401` -> `unauthenticated` (caller redirects to login).
 * - `FLASH_SALE_QUEUE_FULL` (429) -> `queue_full` (buyer has NOT entered the queue; never pauses
 *   polling or sets `queuePendingTarget`, and uses a queue-full alert title instead of rate-limit).
 * - Other `429` / `RATE_LIMITED` / `RATE_LIMIT_EXCEEDED` -> `rate_limited` (pauses polling with
 *   rate-limit title).
 * - All other errors -> `other` (generic queue error title, never mislabeled as rate-limiting).
 */
export function classifyFlashSaleQueueClientError(input: {
  phase: "join" | "poll";
  status?: number | null;
  code?: string | null;
  message?: string | null;
}): FlashSaleQueueClientErrorDecision {
  const status = typeof input.status === "number" ? input.status : 0;
  const code = (input.code ?? "").trim().toUpperCase();
  const rawMessage = (input.message ?? "").trim();

  if (status === 401 || code === "UNAUTHENTICATED") {
    return {
      kind: "unauthenticated",
      title: "",
      message: rawMessage,
      pausePolling: false,
      keepPendingTarget: false,
    };
  }

  if (code === "FLASH_SALE_QUEUE_FULL") {
    return {
      kind: "queue_full",
      title: "Hàng chờ Flash Sale đã đầy",
      message: rawMessage || FLASH_SALE_QUEUE_FULL_MESSAGE,
      pausePolling: false,
      keepPendingTarget: false,
    };
  }

  if (status === 429 || code === "RATE_LIMITED" || code === "RATE_LIMIT_EXCEEDED") {
    return {
      kind: "rate_limited",
      title: "Tạm giới hạn lượt kiểm tra hàng đợi",
      message: rawMessage || formatQueueRateLimitMessage(),
      pausePolling: true,
      keepPendingTarget: true,
    };
  }

  return {
    kind: "other",
    title: "Không thể xếp hàng mua Flash Sale",
    message:
      rawMessage ||
      (input.phase === "poll"
        ? "Không thể kiểm tra vị trí hàng đợi lúc này. Vui lòng thử lại."
        : "Không thể vào hàng đợi Flash Sale lúc này. Vui lòng thử lại sau."),
    pausePolling: false,
    keepPendingTarget: input.phase === "poll",
  };
}

export function extractQueueEnabledByFlashSaleId(
  flashSales: ReadonlyArray<{ id?: string; queue_enabled?: boolean }> | null | undefined
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!Array.isArray(flashSales)) return out;
  for (const fs of flashSales) {
    const id = typeof fs?.id === "string" ? fs.id.trim() : "";
    if (!id) continue;
    out[id] = Boolean(fs.queue_enabled);
  }
  return out;
}

export function saveFlashAdmissionToken(
  input: {
    flashSaleId: string;
    token: string;
    expiresAt?: string | null;
    fallbackTtlMs?: number;
  },
  storage: StorageLike | null = defaultSessionStorage()
): void {
  if (!storage) return;
  const flashSaleId = input.flashSaleId.trim();
  const token = input.token.trim();
  if (!flashSaleId || !token) return;
  const parsedExp = input.expiresAt ? Date.parse(input.expiresAt) : Number.NaN;
  const expiresAtMs = Number.isFinite(parsedExp)
    ? parsedExp
    : Date.now() + (input.fallbackTtlMs ?? 120_000);
  try {
    storage.setItem(
      FLASH_ADMISSION_STORAGE_KEY,
      JSON.stringify({ flashSaleId, token, expiresAtMs } satisfies StoredFlashAdmission)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function readActiveFlashAdmissionToken(
  nowMs = Date.now(),
  storage: StorageLike | null = defaultSessionStorage()
): StoredFlashAdmission | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(FLASH_ADMISSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredFlashAdmission>;
    if (
      typeof parsed?.flashSaleId !== "string" ||
      !parsed.flashSaleId.trim() ||
      typeof parsed?.token !== "string" ||
      !parsed.token.trim() ||
      typeof parsed?.expiresAtMs !== "number" ||
      !Number.isFinite(parsed.expiresAtMs) ||
      parsed.expiresAtMs <= nowMs
    ) {
      storage.removeItem(FLASH_ADMISSION_STORAGE_KEY);
      return null;
    }
    return {
      flashSaleId: parsed.flashSaleId.trim(),
      token: parsed.token.trim(),
      expiresAtMs: parsed.expiresAtMs,
    };
  } catch {
    return null;
  }
}

export function clearFlashAdmissionToken(
  storage: StorageLike | null = defaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(FLASH_ADMISSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export interface ResolvedAdmittedTokenResult {
  kind: "admitted" | "waiting" | "ended" | "not_in_queue" | "missing_token";
  token?: string;
  expiresAt?: string | null;
  status: FlashSaleQueueStatusDTO;
}

/**
 * Resolves a Flash Sale queue response for `ADMITTED`:
 * - Uses `initial.admission_token` directly when non-empty.
 * - Otherwise reuses a non-expired cached token for the same `flashSaleId` from storage.
 * - Otherwise calls `rejoinQueue()` (POST .../queue) once to obtain a fresh admission token.
 * - Only returns `missing_token` if the retry still yields `ADMITTED` with an empty token.
 */
export async function resolveAdmittedQueueToken(input: {
  flashSaleId: string;
  initial: FlashSaleQueueStatusDTO;
  rejoinQueue: () => Promise<FlashSaleQueueStatusDTO>;
  storage?: StorageLike | null;
  nowMs?: number;
}): Promise<ResolvedAdmittedTokenResult> {
  const mapNonAdmitted = (dto: FlashSaleQueueStatusDTO): ResolvedAdmittedTokenResult | null => {
    if (dto.status === "WAITING") return { kind: "waiting", status: dto };
    if (dto.status === "ENDED") return { kind: "ended", status: dto };
    if (dto.status === "NOT_IN_QUEUE") return { kind: "not_in_queue", status: dto };
    return null;
  };

  const nonAdmitted = mapNonAdmitted(input.initial);
  if (nonAdmitted) return nonAdmitted;

  const directToken = (input.initial.admission_token ?? "").trim();
  if (directToken) {
    return {
      kind: "admitted",
      token: directToken,
      expiresAt: input.initial.admission_expires_at,
      status: input.initial,
    };
  }

  const cleanFlashSaleId = input.flashSaleId.trim();
  const cached = readActiveFlashAdmissionToken(input.nowMs, input.storage);
  if (cached && cached.flashSaleId === cleanFlashSaleId && cached.token) {
    return {
      kind: "admitted",
      token: cached.token,
      expiresAt: new Date(cached.expiresAtMs).toISOString(),
      status: input.initial,
    };
  }

  const retried = await input.rejoinQueue();
  const retriedNonAdmitted = mapNonAdmitted(retried);
  if (retriedNonAdmitted) return retriedNonAdmitted;

  const retriedToken = (retried.admission_token ?? "").trim();
  if (retriedToken) {
    return {
      kind: "admitted",
      token: retriedToken,
      expiresAt: retried.admission_expires_at,
      status: retried,
    };
  }

  return { kind: "missing_token", status: retried };
}
