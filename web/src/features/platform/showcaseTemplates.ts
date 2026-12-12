import type React from "react";
import { PLATFORM_TEMPLATES } from "@/features/site/templateCatalog";

export type ShowcaseTemplateKey = "sport-active" | "luxury-maison" | "craft-atelier" | "editorial";

export interface ShowcaseTemplateSpec {
  key: ShowcaseTemplateKey;
  label: string;
  defaultBrand: string;
  mode: "light" | "dark";
  accent: string;
  accentText: string;
  primaryImg: string;
  headline: string;
  sampleProduct: string;
  samplePriceVnd: number;
  chips: readonly string[];
}

const DARK_TEMPLATE_KEYS = new Set<ShowcaseTemplateKey>(["sport-active", "luxury-maison"]);

const SHOWCASE_MEDIA: Record<
  ShowcaseTemplateKey,
  {
    label: string;
    primaryImg: string;
    headline: string;
    sampleProduct: string;
    samplePriceVnd: number;
    chips: readonly string[];
  }
> = {
  "sport-active": {
    label: "Thể thao",
    primaryImg: "/banners/campaign-running.jpg",
    headline: "Nhẹ bước chạy nắng sớm",
    sampleProduct: "Áo Dry-Fit 145gsm",
    samplePriceVnd: 249000,
    chips: ["Dry-Fit 145gsm", "Co giãn 4 chiều"],
  },
  "luxury-maison": {
    label: "Cao cấp",
    primaryImg: "/models/model-polo-det-kim-den.jpg",
    headline: "Tĩnh lặng của chất liệu",
    sampleProduct: "Áo Polo Dệt Kim Đen",
    samplePriceVnd: 389000,
    chips: ["Lô nhỏ", "Hoàn thiện kỹ"],
  },
  "craft-atelier": {
    label: "Xưởng dệt",
    primaryImg: "/models/model-ao-thun-xam-da.jpg",
    headline: "Từ xưởng dệt đến tủ đồ",
    sampleProduct: "Áo Thun Cotton 220gsm",
    samplePriceVnd: 229000,
    chips: ["Cotton 220gsm", "Đổi kích cỡ 45 ngày"],
  },
  editorial: {
    label: "Tạp chí",
    primaryImg: "/models/model-ao-thun-xanh-than.jpg",
    headline: "Đường cắt nhẹ vai đô thị",
    sampleProduct: "Áo Thun Xanh Than",
    samplePriceVnd: 259000,
    chips: ["Thu Đông", "Phối theo bộ"],
  },
};

const SHOWCASE_ORDER: readonly ShowcaseTemplateKey[] = [
  "sport-active",
  "luxury-maison",
  "craft-atelier",
  "editorial",
];

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace(/^#/, "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return hexA;
  const t = Math.max(0, Math.min(1, ratioB));
  const out = [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function ensureAccentContrast(accentHex: string, bgHex: string, mode: "light" | "dark"): string {
  if (contrastRatio(accentHex, bgHex) >= 4.5) return accentHex;
  const target = mode === "dark" ? "#FFFFFF" : "#1F3038";
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixHex(accentHex, target, step * 0.05);
    if (contrastRatio(candidate, bgHex) >= 4.5) return candidate;
  }
  return target;
}

function pickPrimaryForeground(accentHex: string): string {
  return contrastRatio(accentHex, "#FFFFFF") >= contrastRatio(accentHex, "#1F3038")
    ? "#FFFFFF"
    : "#1F3038";
}

export const SHOWCASE_TEMPLATES: readonly ShowcaseTemplateSpec[] = SHOWCASE_ORDER.map((key) => {
  const tpl = PLATFORM_TEMPLATES.find((item) => item.id === key);
  const theme = tpl?.config.theme;
  const media = SHOWCASE_MEDIA[key];
  const mode = DARK_TEMPLATE_KEYS.has(key) ? "dark" : "light";
  const baseBg = mode === "dark" ? "#12161B" : "#FFFFFF";
  const rawAccent = theme?.accent_color || (mode === "dark" ? "#66CCD7" : "#0D7480");
  const accent = ensureAccentContrast(rawAccent, baseBg, mode);
  return {
    key,
    label: media.label,
    defaultBrand: theme?.brand_name || media.label,
    mode,
    accent,
    accentText: pickPrimaryForeground(accent),
    primaryImg: media.primaryImg,
    headline: media.headline,
    sampleProduct: media.sampleProduct,
    samplePriceVnd: media.samplePriceVnd,
    chips: media.chips,
  };
});

/** Scoped `--ui-*` variables for `StorefrontStageMini` matching the unified light/dark storefront contract. */
export function buildShowcaseStageVars(template: ShowcaseTemplateSpec): React.CSSProperties {
  if (template.mode === "dark") {
    return {
      ["--ui-background" as string]: "#12161B",
      ["--ui-foreground" as string]: "#E6ECEF",
      ["--ui-card" as string]: "#1A2026",
      ["--ui-card-foreground" as string]: "#E6ECEF",
      ["--ui-muted" as string]: "#222A31",
      ["--ui-muted-foreground" as string]: "#9FB0B8",
      ["--ui-secondary" as string]: "#222A31",
      ["--ui-secondary-foreground" as string]: "#E6ECEF",
      ["--ui-border" as string]: "#2A333B",
      ["--ui-primary" as string]: template.accent,
      ["--ui-primary-foreground" as string]: template.accentText,
      ["--ui-brand" as string]: template.accent,
      ["--ui-brand-foreground" as string]: template.accentText,
    };
  }

  return {
    ["--ui-background" as string]: "#FFFFFF",
    ["--ui-foreground" as string]: "#1F3038",
    ["--ui-card" as string]: "#FFFFFF",
    ["--ui-card-foreground" as string]: "#1F3038",
    ["--ui-muted" as string]: "#EFF3F5",
    ["--ui-muted-foreground" as string]: "#52626A",
    ["--ui-secondary" as string]: "#EFF3F5",
    ["--ui-secondary-foreground" as string]: "#1F3038",
    ["--ui-border" as string]: "#DDE4E8",
    ["--ui-primary" as string]: template.accent,
    ["--ui-primary-foreground" as string]: template.accentText,
    ["--ui-brand" as string]: template.accent,
    ["--ui-brand-foreground" as string]: template.accentText,
  };
}
