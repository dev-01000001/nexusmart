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
