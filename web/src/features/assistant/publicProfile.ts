// Lightweight, zero-dependency public assistant profile normalizer, shop_id validator,
// dock channel resolver, and in-memory fetch deduplication cache.
// Kept free of React/Next/assistantTypes imports so SiteSupportDock stays lean.

export interface PublicAssistantProfile {
  enabled: boolean;
  displayName: string;
  greeting: string;
  starterPrompts: string[];
}

export interface PublicAssistantProfileWire {
  enabled: boolean;
  display_name: string;
  greeting: string;
  starter_prompts: string[];
}

export const DEFAULT_PUBLIC_ASSISTANT_PROFILE: PublicAssistantProfile = {
  enabled: true,
  displayName: "",
  greeting: "",
  starterPrompts: [],
};

const SAFE_SHOP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_DISPLAY_NAME_RUNES = 30;
const MAX_GREETING_RUNES = 300;
const MAX_STARTER_PROMPTS = 4;
const MAX_STARTER_PROMPT_RUNES = 50;

function trimRunes(raw: string, maxRunes: number): string {
  const chars = Array.from(raw.trim());
  return chars.length <= maxRunes ? chars.join("") : chars.slice(0, maxRunes).join("").trim();
}

/** Validates a `shop_id` query/path identifier safely on both BFF server and client. */
export function isSafeAssistantShopId(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  return SAFE_SHOP_ID_RE.test(raw.trim());
}

/**
 * Normalizes the public assistant profile response, whitelisting ONLY the 4 public fields
 * (`enabled`, `display_name`, `greeting`, `starter_prompts`) and applying safe defaults on missing fields.
 */
export function normalizePublicAssistantProfile(raw: unknown): PublicAssistantProfile {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...DEFAULT_PUBLIC_ASSISTANT_PROFILE,
      starterPrompts: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const rawDisplayName =
    typeof obj.display_name === "string"
      ? obj.display_name
      : typeof obj.displayName === "string"
        ? obj.displayName
        : "";
  const rawGreeting = typeof obj.greeting === "string" ? obj.greeting : "";
  const rawPrompts = Array.isArray(obj.starter_prompts)
    ? obj.starter_prompts
    : Array.isArray(obj.starterPrompts)
      ? obj.starterPrompts
      : [];

  const starterPrompts: string[] = [];
  const seen = new Set<string>();
  for (const item of rawPrompts) {
    if (typeof item !== "string") continue;
    const clean = trimRunes(item, MAX_STARTER_PROMPT_RUNES);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    starterPrompts.push(clean);
    if (starterPrompts.length >= MAX_STARTER_PROMPTS) break;
  }

  return {
    enabled,
    displayName: trimRunes(rawDisplayName, MAX_DISPLAY_NAME_RUNES),
    greeting: trimRunes(rawGreeting, MAX_GREETING_RUNES),
    starterPrompts,
  };
}

/** Converts a normalized profile back to the strict 4-field public BFF wire format. */
export function toPublicAssistantProfileWire(
  profile: PublicAssistantProfile
): PublicAssistantProfileWire {
  return {
    enabled: profile.enabled,
    display_name: profile.displayName,
    greeting: profile.greeting,
    starter_prompts: [...profile.starterPrompts],
  };
}

/**
 * Resolves effective support dock channels:
 * - Assistant is shown ONLY when BOTH the site layout slot (`showAssistant`) AND the shop's
 *   public assistant profile (`profileEnabled !== false`) allow it.
 * - Dock hides completely when neither chat nor assistant is available.
 */
export function resolveEffectiveSupportChannels(input: {
  showChat: boolean;
  showAssistant: boolean;
  profileEnabled?: boolean | null;
}): {
  showChat: boolean;
  showAssistant: boolean;
  showDock: boolean;
} {
  const effectiveShowAssistant = Boolean(input.showAssistant) && input.profileEnabled !== false;
  const effectiveShowChat = Boolean(input.showChat);
  return {
    showChat: effectiveShowChat,
    showAssistant: effectiveShowAssistant,
    showDock: effectiveShowChat || effectiveShowAssistant,
  };
}

/** Returns the display title for the assistant in dock/widget (plain text, fallback "Trợ lý AI"). */
export function resolveAssistantDisplayName(
  profile?: Pick<PublicAssistantProfile, "displayName"> | null
): string {
  const clean = profile?.displayName?.trim() ?? "";
  return clean || "Trợ lý AI";
}

const profilePromiseCache = new Map<string, Promise<PublicAssistantProfile>>();

export function clearPublicAssistantProfileCache(): void {
  profilePromiseCache.clear();
}

/**
 * Fetches `/api/assistant/profile?shop_id=...` once per `shopId` (deduplicated across
 * `SiteSupportDock` and `SiteAssistantWidget`). Failures safely resolve to defaults without
 * blocking the widget. Preview mode passes `bypassCache: true` to always read fresh settings.
 */
export function fetchPublicAssistantProfile(
  shopId: string,
  opts: { bypassCache?: boolean } = {}
): Promise<PublicAssistantProfile> {
  const cleanShopId = (shopId ?? "").trim();
  if (!isSafeAssistantShopId(cleanShopId)) {
    return Promise.resolve({
      ...DEFAULT_PUBLIC_ASSISTANT_PROFILE,
      starterPrompts: [],
    });
  }

  if (!opts.bypassCache) {
    const cached = profilePromiseCache.get(cleanShopId);
    if (cached) return cached;
  }

  const request = (async (): Promise<PublicAssistantProfile> => {
    try {
      const res = await fetch(`/api/assistant/profile?shop_id=${encodeURIComponent(cleanShopId)}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        if (!opts.bypassCache) profilePromiseCache.delete(cleanShopId);
        return {
          ...DEFAULT_PUBLIC_ASSISTANT_PROFILE,
          starterPrompts: [],
        };
      }
      const data: unknown = await res.json();
      return normalizePublicAssistantProfile(data);
    } catch {
      if (!opts.bypassCache) profilePromiseCache.delete(cleanShopId);
      return {
        ...DEFAULT_PUBLIC_ASSISTANT_PROFILE,
        starterPrompts: [],
      };
    }
  })();

  if (!opts.bypassCache) {
    profilePromiseCache.set(cleanShopId, request);
  }
  return request;
}
