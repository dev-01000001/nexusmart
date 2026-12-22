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
