import { foldVietnamese } from "../../lib/text.ts";

export type HelpTopic =
  "all" | "mo-gian-hang" | "giao-dien" | "thanh-toan" | "mua-hang" | "bao-mat";

export interface HelpFaqItem {
  id: string;
  anchor?: string;
  topic: Exclude<HelpTopic, "all">;
  question: string;
  answer: string;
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
