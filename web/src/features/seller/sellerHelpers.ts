const SENTENCE_END_PUNCTUATION_RE = /[.!?…]$/;

/**
 * Returns true when the trimmed text already ends with sentence-ending punctuation
 * (".", "!", "?", or "…"), so callers avoid appending a duplicate period.
 */
export function endsWithSentencePunctuation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return SENTENCE_END_PUNCTUATION_RE.test(trimmed);
}
