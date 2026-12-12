// Safe, zero-dependency markdown renderer for buyer & seller AI text (no dangerouslySetInnerHTML).
import { createElement as h, Fragment, type ComponentType, type ReactNode } from "react";
import { normalizeLegacyRelativeUrl } from "../../lib/legacyPaths.ts";
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";
import type { AssistantCitation } from "./assistantTypes.ts";

export type AssistantLinkComponent = ComponentType<{
  href: string;
  className?: string;
  children?: ReactNode;
}>;
export interface AssistantMarkdownClassNames {
  paragraph?: string;
  heading?: string;
  list?: string;
  orderedList?: string;
  listItem?: string;
  blockquote?: string;
  hr?: string;
  tableWrap?: string;
  table?: string;
  th?: string;
  td?: string;
  strong?: string;
  link?: string;
}
export interface RenderAssistantMarkdownOptions {
  stripUuids?: boolean;
  streaming?: boolean;
  LinkComponent?: AssistantLinkComponent;
  classNames?: AssistantMarkdownClassNames;
}

const HEADING_RE = /^\s{0,3}#{1,6}[ \t]+(.*)$/;
const PARTIAL_HEADING_RE = /^\s{0,3}#{1,6}[ \t]*$/;
const BLOCKQUOTE_RE = /^\s{0,3}>[ \t]?(.*)$/;
const ORDERED_RE = /^\s*(\d{1,4})[.)][ \t]+/;
const BULLET_RE = /^\s*[-*•][ \t]+/;
const TOKEN_RE = /\*\*(?!\*)(.+?)\*\*|`([^`]+)`|\[([^[\]]+)\]\(([^()\s]+)\)/g;
const LINK_URL_RE = /\]\(([^()\s]+)\)/g;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ID_LBL = "(?:mã(?: (?:sp|sản phẩm|sku|id|hội thoại|đơn(?: hàng)?))?|id|sku)";
const SP = "[ \\t]{0,4}";
const UUID_RE = new RegExp(
  `\\(${SP}(?:${ID_LBL}${SP}[:：]${SP})?\`?${UUID}\`?${SP}\\)|${ID_LBL}${SP}[:：]${SP}\`?${UUID}\`?(?:${SP}[,;])?|\`?\\b${UUID}\\b\`?`,
  "gi"
);
const STREAM_ID_RE = new RegExp(`\\(${SP}${ID_LBL}${SP}[:：]${SP}\`?[0-9a-f-]{0,36}\`?$`, "i");

const ALLOWED_SITE_EXACT_ROUTES = new Set([
  "/",
  "/about",
  "/account",
  "/cart",
  "/checkout",
  "/flash-sale",
  "/forgot-password",
  "/login",
  "/policies",
  "/register",
  "/reset-password",
  "/search",
  "/track-order",
  "/vouchers",
]);

const ALLOWED_SITE_OPTIONAL_CHILD_ROUTES = new Set(["/products", "/orders"]);
const ALLOWED_SITE_REQUIRED_CHILD_PREFIXES = [
  "/collections/",
  "/pages/",
  "/checkout/pending/",
] as const;

function isRealSiteMarkdownPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (ALLOWED_SITE_EXACT_ROUTES.has(normalized)) {
    return true;
  }
  for (const base of ALLOWED_SITE_OPTIONAL_CHILD_ROUTES) {
    if (normalized === base) return true;
    if (normalized.startsWith(`${base}/`)) {
      const rest = normalized.slice(base.length + 1);
      return rest.length > 0 && !rest.includes("/");
    }
  }
  for (const prefix of ALLOWED_SITE_REQUIRED_CHILD_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      const rest = normalized.slice(prefix.length);
      return rest.length > 0 && !rest.includes("/");
    }
  }
  return false;
}

const POLICY_SLUG_RE = /^\/policies\/[a-z0-9-]+$/i;

/**
 * Allows ONLY safe internal paths targeting real storefront routes on `(site)/s/[host]`.
 * Policy RAG links like `/policies/<slug>#<anchor>` are rewritten to `/policies#info-policies`
 * (the storefront's real policies route), while unknown internal paths, external URLs, and
 * unsafe schemes return `""` so markdown renders them as plain text.
 */
export function sanitizeAssistantLinkUrl(raw: string): string {
  const safe = sanitizeSafeUrl(raw);
  if (!safe.startsWith("/")) return "";
  const canonical = normalizeLegacyRelativeUrl(safe, "site");
  const pathname = canonical.split(/[?#]/)[0] ?? "";
  const trimmedPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (POLICY_SLUG_RE.test(trimmedPath)) {
    return "/policies#info-policies";
  }
  return isRealSiteMarkdownPath(pathname) ? canonical : "";
}

/** O(n) thematic break check (`---`, `***`, `___`, optionally spaced) with zero ReDoS risk. */
function isHorizontalRuleLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return false;
  const ch = trimmed[0];
  if (ch !== "-" && ch !== "*" && ch !== "_") return false;
  let count = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (c === ch) {
      count++;
    } else if (c !== " " && c !== "\t") {
      return false;
    }
  }
  return count >= 3;
}

/** O(n) GFM pipe table row splitter supporting escaped `\|`. */
function splitTableRow(rawLine: string): string[] {
  const trimmed = rawLine.trim();
  let start = 0;
  let end = trimmed.length;
  if (start < end && trimmed[start] === "|") start++;
  if (end > start && trimmed[end - 1] === "|") {
    let backslashes = 0;
    for (let k = end - 2; k >= start && trimmed[k] === "\\"; k--) backslashes++;
    if (backslashes % 2 === 0) end--;
  }
  const cells: string[] = [];
  let current = "";
  for (let i = start; i < end; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < end && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/** O(n) GFM table delimiter check (`|---|`, `| --- | :---: | ---: |`, `---|---`). */
function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  for (const cell of cells) {
    if (cell.length < 3) return false;
    let i = 0;
    let j = cell.length - 1;
    if (cell[i] === ":") i++;
    if (j >= i && cell[j] === ":") j--;
    const dashCount = j - i + 1;
    if (dashCount < 3) return false;
    for (let k = i; k <= j; k++) {
      if (cell[k] !== "-") return false;
    }
  }
  return true;
}

function stripUuidsFromLine(line: string, isTail: boolean): string {
  const urls: string[] = [];
  const clean = line.replace(/\u0000/g, "");
  const mask = clean.replace(LINK_URL_RE, (_, u: string) => `](\u0000${urls.push(u) - 1}\u0000)`);
  let out = mask.replace(UUID_RE, "");
  if (isTail) out = out.replace(STREAM_ID_RE, "");
  if (out === mask) return line;
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/([(\[])(?: ?[,;] ?| )/g, "$1")
    .replace(/(?: ?[,;] ?| )([)\]])/g, "$1")
    .replace(/ ([,.;:!?])/g, "$1")
    .replace(/\(\)|\[\]/g, "")
    .replace(/\u0000(\d+)\u0000/g, (_, idx: string) => urls[Number(idx)] ?? "");
}

function cleanPlain(text: string, isTail: boolean): string {
  let out = text.replace(/\*\*(?=\S|$)/g, "").replace(/`(?=\S)/g, "");
  if (!isTail) return out;
  out = out.replace(/\[([^[\]]+)\]\([^\s)]*$/, "$1");
  let end = out.length;
  while (end > 0 && (out[end - 1] === "*" || out[end - 1] === "`")) end--;
  return end === out.length ? out : out.slice(0, end);
}

/**
 * Extracts all sanitized internal link `href`s that `renderAssistantMarkdown` would render as links.
 * Used to omit redundant citation links when the assistant body already links to the same route.
 */
export function extractAssistantMarkdownLinkHrefs(raw: string): Set<string> {
  const hrefs = new Set<string>();
  if (!raw) return hrefs;
  for (const m of raw.matchAll(TOKEN_RE)) {
    const label = m[3];
    const rawUrl = m[4];
    if (!label || !rawUrl) continue;
    const href = sanitizeAssistantLinkUrl(rawUrl);
    const text = label.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
    if (href && text.trim()) {
      hrefs.add(href);
    }
  }
  return hrefs;
}

/**
 * Filters and deduplicates citations for compact inline display:
 * - sanitizes each `cit.href` through `sanitizeAssistantLinkUrl` (same rules as markdown links),
 * - drops citations whose sanitized `href` already appears as a markdown link in `markdownContent`,
 * - removes duplicates so the same source is never repeated.
 */
export function filterDisplayCitations(
  citations: ReadonlyArray<AssistantCitation> | undefined,
  markdownContent: string
): AssistantCitation[] {
  if (!citations || citations.length === 0) return [];
  const bodyHrefs = extractAssistantMarkdownLinkHrefs(markdownContent);
  const seenPairs = new Set<string>();
  const seenNonPolicyHrefs = new Set<string>();
  const out: AssistantCitation[] = [];

  for (const cit of citations) {
    const safeHref = sanitizeAssistantLinkUrl(cit.href);
    if (!safeHref || bodyHrefs.has(safeHref)) continue;
    const title = cit.title.trim();
    if (!title) continue;
    const pairKey = `${safeHref}|${title.toLowerCase()}`;
    if (seenPairs.has(pairKey)) continue;
    if (safeHref !== "/policies#info-policies" && seenNonPolicyHrefs.has(safeHref)) continue;
    seenPairs.add(pairKey);
    if (safeHref !== "/policies#info-policies") {
      seenNonPolicyHrefs.add(safeHref);
    }
    out.push({ title, href: safeHref });
  }

  return out;
}

export function renderAssistantMarkdown(
  raw: string,
  opts: RenderAssistantMarkdownOptions = {}
): ReactNode {
  if (!raw) return null;
  const { stripUuids = true, streaming = false, classNames: cls, LinkComponent } = opts;
  const rawLines = raw.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let para: ReactNode[][] = [];
  let ulItems: ReactNode[][] = [];
  let olItems: ReactNode[][] = [];
  let olStart = 1;
  let quoteLines: ReactNode[][] = [];

  const renderInline = (line: string, pfx: string, isTail: boolean): ReactNode[] => {
    const nodes: ReactNode[] = [];
    let last = 0;
    let n = 0;
    for (const m of line.matchAll(TOKEN_RE)) {
      const start = m.index ?? 0;
      if (start > last) nodes.push(cleanPlain(line.slice(last, start), false));
      const [, bold, code, label, rawUrl] = m;
      const key = `${pfx}-${n++}`;
      if (bold) nodes.push(h("strong", { key, className: cls?.strong }, bold));
      else if (code) nodes.push(code);
      else if (label && rawUrl) {
        const href = sanitizeAssistantLinkUrl(rawUrl);
        const text = label.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
        nodes.push(
          href && text.trim()
            ? h(LinkComponent ?? "a", { key, href, className: cls?.link }, text)
            : text
        );
      }
      last = start + m[0].length;
    }
    if (last < line.length) nodes.push(cleanPlain(line.slice(last), isTail));
    return nodes.filter((node) => node !== "");
  };

  const prepareLine = (text: string, isTail: boolean): string =>
    stripUuids ? stripUuidsFromLine(text, isTail).trim() : text.trim();

  const isBlankNodes = (nodes: ReactNode[]): boolean =>
    nodes.every((x) => typeof x === "string" && !x.trim());

  const flush = () => {
    if (para.length) {
      const k = `p-${blocks.length}`;
      const kids = para.flatMap((ln, i) => (i ? [h("br", { key: `${k}b${i}` }), ...ln] : ln));
      blocks.push(h("p", { key: k, className: cls?.paragraph }, kids));
      para = [];
    }
    if (ulItems.length) {
      const k = `ul-${blocks.length}`;
      const lis = ulItems.map((it, i) =>
        h("li", { key: `${k}-${i}`, className: cls?.listItem }, it)
      );
      blocks.push(h("ul", { key: k, className: cls?.list }, lis));
      ulItems = [];
    }
    if (olItems.length) {
      const k = `ol-${blocks.length}`;
      const lis = olItems.map((it, i) =>
        h("li", { key: `${k}-${i}`, className: cls?.listItem }, it)
      );
      blocks.push(
        h(
          "ol",
          {
            key: k,
            ...(olStart > 1 ? { start: olStart } : {}),
            className: cls?.orderedList ?? "my-1 list-decimal space-y-1 pl-5",
          },
          lis
        )
      );
      olItems = [];
      olStart = 1;
    }
    if (quoteLines.length) {
      const k = `bq-${blocks.length}`;
      const kids = quoteLines.flatMap((ln, i) => (i ? [h("br", { key: `${k}b${i}` }), ...ln] : ln));
      blocks.push(
        h(
          "blockquote",
          {
            key: k,
            className: cls?.blockquote ?? "border-l-2 border-border pl-3 text-muted-foreground",
          },
          kids
        )
      );
      quoteLines = [];
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    if (!rawLine.trim()) {
      flush();
      continue;
    }

    const isTail = streaming && i === rawLines.length - 1;

    // 1. GFM pipe table: header row with `|` followed by separator row (`|---|`).
    if (i + 1 < rawLines.length && rawLine.includes("|") && isTableSeparatorLine(rawLines[i + 1])) {
      flush();
      const headerRaw = splitTableRow(rawLine);
      const bodyRaw: string[][] = [];
      let endIdx = i + 1;
      while (
        endIdx + 1 < rawLines.length &&
        rawLines[endIdx + 1].trim() !== "" &&
        rawLines[endIdx + 1].includes("|") &&
        !isTableSeparatorLine(rawLines[endIdx + 1])
      ) {
        endIdx++;
        bodyRaw.push(splitTableRow(rawLines[endIdx]));
      }
      const colCount = Math.max(headerRaw.length, ...bodyRaw.map((r) => r.length));
      if (colCount > 0) {
        const k = `tbl-${blocks.length}`;
        const renderCell = (cellText: string, cellKey: string, tail: boolean): ReactNode => {
          const clean = prepareLine(cellText, tail);
          if (!clean) return "";
          const nodes = renderInline(clean, cellKey, tail);
          return nodes.length ? nodes : "";
        };
        const ths = Array.from({ length: colCount }, (_, ci) =>
          h(
            "th",
            {
              key: `${k}-h-${ci}`,
              className:
                cls?.th ?? "border-b border-border px-2 py-1.5 font-semibold text-foreground",
            },
            renderCell(headerRaw[ci] ?? "", `${k}h${ci}`, false)
          )
        );
        const trs = bodyRaw.map((row, ri) => {
          const rowIsTail = streaming && i + 2 + ri === rawLines.length - 1;
          return h(
            "tr",
            { key: `${k}-r-${ri}` },
            Array.from({ length: colCount }, (_, ci) =>
              h(
                "td",
                {
                  key: `${k}-r-${ri}-c-${ci}`,
                  className: cls?.td ?? "border-b border-border/60 px-2 py-1.5 align-top",
                },
                renderCell(row[ci] ?? "", `${k}r${ri}c${ci}`, rowIsTail && ci === colCount - 1)
              )
            )
          );
        });
        blocks.push(
          h(
            "div",
            { key: k, className: cls?.tableWrap ?? "my-1.5 overflow-x-auto" },
            h(
              "table",
              {
                key: `${k}-t`,
                className: cls?.table ?? "w-full border-collapse text-left text-xs",
              },
              [
                h("thead", { key: `${k}-hd` }, h("tr", { key: `${k}-hr` }, ths)),
                ...(trs.length > 0 ? [h("tbody", { key: `${k}-bd` }, trs)] : []),
              ]
            )
          )
        );
      }
      i = endIdx;
      continue;
    }

    // 2. Thematic break (`---`, `***`, `___`) — checked before unordered bullets.
    if (isHorizontalRuleLine(rawLine)) {
      flush();
      blocks.push(
        h("hr", { key: `hr-${blocks.length}`, className: cls?.hr ?? "my-2 border-t border-border" })
      );
      continue;
    }

    // 3. ATX Heading (`#`..`######`) -> rendered as compact semibold paragraph (never oversized h1..h6).
    if (isTail && PARTIAL_HEADING_RE.test(rawLine)) {
      flush();
      continue;
    }
    const headingMatch = rawLine.match(HEADING_RE);
    if (headingMatch) {
      flush();
      const rawHeading = headingMatch[1].replace(/[ \t]+#+[ \t]*$/, "").trim();
      const cleanHeading = prepareLine(rawHeading, isTail);
      if (cleanHeading) {
        const nodes = renderInline(cleanHeading, `h${i}`, isTail);
        if (!isBlankNodes(nodes)) {
          blocks.push(
            h(
              "p",
              {
                key: `hd-${blocks.length}`,
                className: cls?.heading ?? "m-0 text-sm font-semibold",
              },
              nodes
            )
          );
        }
      }
      continue;
    }

    // 4. Blockquote (`> ...`)
    const quoteMatch = rawLine.match(BLOCKQUOTE_RE);
    if (quoteMatch) {
      const cleanQuote = prepareLine(quoteMatch[1], isTail);
      if (!cleanQuote) continue;
      const nodes = renderInline(cleanQuote, `q${i}`, isTail);
      if (isBlankNodes(nodes)) continue;
      if (para.length || ulItems.length || olItems.length) flush();
      quoteLines.push(nodes);
      continue;
    }

    // 5. Ordered list (`1. `, `2) `)
    const orderedMatch = rawLine.match(ORDERED_RE);
    if (orderedMatch) {
      const rest = rawLine.slice(orderedMatch[0].length);
      const cleanItem = prepareLine(rest, isTail);
      if (!cleanItem) continue;
      const nodes = renderInline(cleanItem, `o${i}`, isTail);
      if (isBlankNodes(nodes)) continue;
      if (para.length || ulItems.length || quoteLines.length) flush();
      if (olItems.length === 0) {
        const parsedStart = Number.parseInt(orderedMatch[1], 10);
        olStart = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1;
      }
      olItems.push(nodes);
      continue;
    }

    // 6. Unordered bullet list (`- `, `* `, `• `)
    const isBullet = BULLET_RE.test(rawLine);
    const content = isBullet ? rawLine.replace(BULLET_RE, "") : rawLine.trim();
    const cleanLine = prepareLine(content, isTail);
    if (!cleanLine) continue;
    const nodes = renderInline(cleanLine, `l${i}`, isTail);
    if (isBlankNodes(nodes)) continue;

    if (isBullet) {
      if (para.length || olItems.length || quoteLines.length) flush();
      ulItems.push(nodes);
    } else {
      if (ulItems.length || olItems.length || quoteLines.length) flush();
      para.push(nodes);
    }
  }

  flush();
  return blocks.length ? h(Fragment, null, blocks) : null;
}
