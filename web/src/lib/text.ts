/** "Áo Thun  Đỏ " -> "ao thun do": for searching and comparing without accents or letter case. */
export function foldVietnamese(input: string | null | undefined): string {
  return (input ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** "Áo thun Đỏ" -> "ao-thun-do". Never ends in a dash, even when cut at `maxLength`. */
export function slugifyVietnamese(input: string, maxLength = Infinity): string {
  return foldVietnamese(input)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, maxLength)
    .replace(/-+$/, "");
}

/** Joins the text on one line and cuts it at a whole word, with "…", when it is too long. */
export function clipAtWord(input: string, maxLength: number): string {
  const chars = Array.from(input.replace(/\s+/g, " ").trim());
  if (chars.length <= maxLength) return chars.join("");
  const cut = chars.slice(0, maxLength - 1).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : undefined).replace(/[\s,;:.–—-]+$/, "")}…`;
}
