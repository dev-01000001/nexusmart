// Pure helpers for OnePageLaunchHero product metadata formatting.
// Zero React/Next.js imports so Node `--test` executes directly.

const DEFAULT_VARIANT_RE = /^(?:mặc\s*định|default)$/i;

function normalizeKey(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().toLowerCase();
}

function isDefaultToken(raw: string): boolean {
  const clean = raw.replace(/\s+/g, " ").trim();
  return !clean || DEFAULT_VARIANT_RE.test(clean);
}

export interface LaunchVariantSummaryOptions {
  maxGroups?: number;
  maxValuesPerGroup?: number;
}

/**
 * Collapses a list of SKU variant labels (including Cartesian combinations such as
 * `"Khối lượng: 100g · Quy cách: Hộp thiếc"`, `"Khối lượng: 250g · Quy cách: Túi zip"`)
 * into a concise, non-repeating attribute summary:
 * `"Khối lượng: 100g, 250g · Quy cách: Hộp thiếc, Túi zip"`.
 *
 * When variants are plain unlabeled tokens (e.g. `["S", "M", "L"]`), deduplicates and
 * formats them as `"Phân loại: S, M, L"`. Returns `""` when only default/empty tokens exist.
 */
export function formatLaunchVariantSummary(
  rawVariants: ReadonlyArray<string | null | undefined>,
  options: LaunchVariantSummaryOptions = {}
): string {
  const maxGroups = options.maxGroups ?? 4;
  const maxValuesPerGroup = options.maxValuesPerGroup ?? 6;

  const groups = new Map<string, { label: string; values: string[]; seenValues: Set<string> }>();
  const plainValues: string[] = [];
  const seenPlain = new Set<string>();

  for (const raw of rawVariants) {
    const cleanEntry = String(raw ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (isDefaultToken(cleanEntry)) continue;

    const parts = cleanEntry
      .split(/\s*[·|;]\s*/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const part of parts) {
      if (isDefaultToken(part)) continue;
      const colonIdx = part.indexOf(":");
      if (colonIdx > 0) {
        const label = part.slice(0, colonIdx).replace(/\s+/g, " ").trim();
        const value = part
          .slice(colonIdx + 1)
          .replace(/\s+/g, " ")
          .trim();
        if (!label || isDefaultToken(value)) continue;
        const key = normalizeKey(label);
        let group = groups.get(key);
        if (!group) {
          group = { label, values: [], seenValues: new Set<string>() };
          groups.set(key, group);
        }
        const valKey = normalizeKey(value);
        if (!group.seenValues.has(valKey)) {
          group.seenValues.add(valKey);
          group.values.push(value);
        }
      } else {
        const plainKey = normalizeKey(part);
        if (!seenPlain.has(plainKey)) {
          seenPlain.add(plainKey);
          plainValues.push(part);
        }
      }
    }
  }

  if (groups.size > 0) {
    const formattedGroups = Array.from(groups.values())
      .slice(0, maxGroups)
      .map((g) => `${g.label}: ${g.values.slice(0, maxValuesPerGroup).join(", ")}`);
    return formattedGroups.join(" · ");
  }

  if (plainValues.length > 0) {
    return `Phân loại: ${plainValues.slice(0, maxValuesPerGroup).join(", ")}`;
  }

  return "";
}
