import type { ImageSearchResponse } from "@/features/search/imageSearch";
import type { SearchResultItem } from "@/features/search/searchTypes";

export interface PhraseTrial {
  phrase: string;
  items: readonly Pick<SearchResultItem, "name" | "categoryName">[];
}

const words = (text: string): string[] =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * True when a result has the first word of the phrase (the kind of product) in its name or category.
 * Vector search returns loose neighbours, so a T-shirt shop has "results" for a fridge.
 */
export function hasRelevantHit({ phrase, items }: PhraseTrial): boolean {
  const [kind] = words(phrase);
  if (!kind) return false;
  return items.some((item) => words(`${item.name} ${item.categoryName}`).includes(kind));
}

/**
 * Picks the first phrase whose top result is relevant, then the first relevant phrase, then the
 * category, then "no_match". Trials keep model order.
 */
export function pickImageSearch(
  trials: readonly PhraseTrial[],
  stockedCategory: string
): ImageSearchResponse {
  const relevant = trials.filter(hasRelevantHit);
  const best =
    relevant.find((t) => hasRelevantHit({ ...t, items: t.items.slice(0, 1) })) ?? relevant[0];
  if (best) {
    const alternatives = relevant.filter((t) => t !== best).map((t) => t.phrase);
    return {
      status: "ok",
      q: best.phrase,
      category: "",
      alternatives: alternatives.slice(0, 2),
    };
  }
  return {
    status: stockedCategory ? "ok" : "no_match",
    q: "",
    category: stockedCategory,
    alternatives: [],
  };
}

/** Type of the picture from its first bytes, as the gateway reads it. Empty for anything else. */
export function sniffImageType(bytes: Uint8Array): string {
  const head = Buffer.from(bytes.subarray(0, 14)).toString("latin1");
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (/^RIFF[\s\S]{4}WEBPVP/.test(head)) return "image/webp";
  return "";
}
