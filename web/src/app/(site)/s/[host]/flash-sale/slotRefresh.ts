// Pure helpers deciding when the Flash Sale page refreshes server data
// as an `upcoming` or `live` slot reaches its start/end edge (UC-B16).
// Zero React or Next.js imports so Node `--test` executes directly.

export interface FlashSlotEdgeLike {
  id: string;
  status: "upcoming" | "live" | "ended";
  startsAt?: string;
  endsAt?: string;
}

export interface FlashClockAnchor {
  anchorMs: number;
  offsetSec: number;
}

/**
 * Bounded retry schedule (ms) after `secondsLeft` hits 0 on a slot transition edge:
 * - Attempt 1 at +1200ms clears `Math.floor((target - nowMs) / 1000) === 0` (up to 999ms early)
 *   so the server clock has crossed the boundary.
 * - Attempts 2 & 3 (+2500ms, +4000ms) handle minor client/server clock skew before stopping.
 */
export const SLOT_EDGE_REFRESH_DELAYS_MS: readonly number[] = [1200, 2500, 4000];

/**
 * Returns the live display clock timestamp anchored to the latest `serverNowMs`.
 * Immediately discards any stale `offsetSec` on the first render after `router.refresh()`.
 */
export function computeLiveNowMs(serverNowMs: number, clock: FlashClockAnchor): number {
  const offsetSec = clock.anchorMs === serverNowMs ? Math.max(0, Math.trunc(clock.offsetSec)) : 0;
  return serverNowMs + offsetSec * 1000;
}

/**
 * Identifies the active transition edge (`upcoming -> live` or `live -> ended`) of a slot.
 * Returns `null` for `ended` slots, missing slots, or slots without a valid edge timestamp.
 */
export function resolveSlotEdgeKey(slot: FlashSlotEdgeLike | null | undefined): string | null {
  if (!slot?.id) return null;
  if (slot.status !== "upcoming" && slot.status !== "live") return null;
  const edgeIso = slot.status === "upcoming" ? slot.startsAt : slot.endsAt;
  if (!edgeIso || !Number.isFinite(Date.parse(edgeIso))) return null;
  return `${slot.id}:${slot.status}:${edgeIso}`;
}

export interface SlotEdgeRefreshDecision {
  shouldSchedule: boolean;
  edgeKey: string | null;
  delayMs: number;
  nextAttempt: number;
}

/**
 * Pure decision function for scheduling a bounded `router.refresh()` when countdown hits 0.
 */
export function decideSlotEdgeRefresh(input: {
  slot: FlashSlotEdgeLike | null | undefined;
  secondsLeft: number;
  attemptsForEdge: number;
  disabled?: boolean;
  delaysMs?: readonly number[];
}): SlotEdgeRefreshDecision {
  const edgeKey = resolveSlotEdgeKey(input.slot);
  if (input.disabled || !edgeKey || !Number.isFinite(input.secondsLeft) || input.secondsLeft > 0) {
    return { shouldSchedule: false, edgeKey, delayMs: 0, nextAttempt: 0 };
  }

  const delays = input.delaysMs ?? SLOT_EDGE_REFRESH_DELAYS_MS;
  const attempts = Math.max(0, Math.trunc(input.attemptsForEdge || 0));
  if (attempts >= delays.length) {
    return { shouldSchedule: false, edgeKey, delayMs: 0, nextAttempt: attempts };
  }

  return {
    shouldSchedule: true,
    edgeKey,
    delayMs: Math.max(0, Math.trunc(delays[attempts] ?? 1000)),
    nextAttempt: attempts + 1,
  };
}
