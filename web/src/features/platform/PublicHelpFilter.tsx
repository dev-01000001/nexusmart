import { normalizeLegacyHash } from "../../lib/legacyPaths.ts";

export type HelpTopic =
  "all" | "mo-gian-hang" | "giao-dien" | "thanh-toan" | "mua-hang" | "bao-mat";

export interface HelpFaqItem {
  id: string;
  anchor?: string;
  topic: Exclude<HelpTopic, "all">;
  question: string;
  answer: string;
}

export type HelpHashTarget =
  | { tab: Exclude<HelpTopic, "all">; faqId: string; elementId: string }
  | { tab: Exclude<HelpTopic, "all">; faqId: null; elementId: "help-faq-panel" };

/**
 * Resolve a `/help#...` fragment to either its topic tab or a specific FAQ item.
 * Topic tab IDs match the raw fragment FIRST so `#bao-mat` selects the "Bảo mật"
 * tab instead of being rewritten by legacy anchor mapping to a single FAQ.
 * FAQ matches always select the FAQ's own topic tab instead of forcing "all".
 */
export function resolveHelpHashTarget(
  rawHash: string,
  faqs: readonly HelpFaqItem[],
  topics: readonly { id: HelpTopic }[]
): HelpHashTarget | null {
  const cleanRaw = rawHash.replace(/^#/, "");
  if (!cleanRaw) return null;

  const matchedTopic = topics.find((tab) => tab.id !== "all" && tab.id === cleanRaw);
  if (matchedTopic && matchedTopic.id !== "all") {
    return { tab: matchedTopic.id, faqId: null, elementId: "help-faq-panel" };
  }

  const normalized = normalizeLegacyHash(cleanRaw);
  const matchedFaq = faqs.find((item) => item.anchor === normalized || item.id === normalized);
  if (matchedFaq) {
    return {
      tab: matchedFaq.topic,
      faqId: matchedFaq.id,
      elementId: matchedFaq.anchor || matchedFaq.id,
    };
  }

  return null;
}

/**
 * Strip Vietnamese diacritics via Unicode NFD decomposition, normalize đ/Đ,
 * fold to lowercase, and collapse repeated whitespace for client-side FAQ search.
 */
export function foldVietnamese(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Filter FAQ entries by topic and Vietnamese-diacritic-insensitive keyword query
 * across both `question` and `answer`. An empty or whitespace-only query returns
 * every entry matching the active topic.
 */
export function filterHelpFaqs<T extends HelpFaqItem>(
  faqs: readonly T[],
  query: string,
  topic: HelpTopic = "all"
): T[] {
  const normalizedQuery = foldVietnamese(query);
  const tokens = normalizedQuery ? normalizedQuery.split(" ") : [];

  return faqs.filter((item) => {
    if (topic !== "all" && item.topic !== topic) return false;
    if (tokens.length === 0) return true;
    const haystack = foldVietnamese(`${item.question} ${item.answer}`);
    return tokens.every((token) => haystack.includes(token));
  });
}
