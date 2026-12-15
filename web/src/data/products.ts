export type CategorySlug =
  "ao-thun" | "ao-polo" | "ao-khoac" | "quan-short" | "quan-jogger" | "do-lot" | "tat-phu-kien";

export type ApparelLeafCategorySlug =
  | "cotton-compact"
  | "the-thao-dryfit"
  | "oversize-260gsm"
  | "polo-pique"
  | "polo-det-kim"
  | "ao-khoac-gio"
  | "short-daily"
  | "short-chay-bo"
  | "short-linen"
  | "jogger-terry"
  | "jogger-tech"
  | "boxer-modal"
  | "brief-tre"
  | "tat-co-trung"
  | "tat-the-thao";

export type SizeCode = "S" | "M" | "L" | "XL" | "2XL";
export type GenderCode = "nam" | "nu" | "unisex";

export type MaterialCode =
  | "cotton-compact"
  | "cotton-heavy"
  | "polyester-dryfit"
  | "pique-cotton"
  | "viscose-knit"
  | "cotton-twill"
  | "polyamide-active"
  | "linen-cotton"
  | "french-terry"
  | "nylon-tech"
  | "modal"
  | "bamboo"
  | "nylon-ripstop";

export type FitCode = "slim" | "regular" | "relaxed" | "oversize" | "athletic";

export type OccasionCode = "hang-ngay" | "cong-so" | "the-thao" | "du-lich" | "mac-nha";

export type SportCode = "chay-bo" | "gym" | "cau-long" | "di-bo" | "dap-xe";

export type FabricFeatureCode =
  | "tham-hut"
  | "nhanh-kho"
  | "co-gian-4-chieu"
  | "it-nhan"
  | "khang-mui"
  | "truot-nuoc"
  | "thoang-khi"
  | "giu-form";

export type PatternCode = "tron" | "gan" | "det-lo" | "phoi-mau";

export type ProductBadge = "moi" | "ban-chay" | "pre-order" | "outlet";

export type ShopSizeChartKind = "top" | "bottom" | "jogger" | "underwear" | "sock";

export interface CategoryInfo {
  slug: CategorySlug;
  name: string;
  description: string;
  featuredImage: string;
  benefitSummary?: string;
  parentSlug?: string;
  subCategories?: Array<{ slug: string; name: string; benefit: string }>;
}

export interface ProductColor {
  code: string;
  name: string;
  hex: string;
  image: string;
}

export interface ProductSku {
  skuCode: string;
  colorCode: string;
  size: SizeCode;
  stock: number; // integer >= 0
  price: number; // integer VND
  skuId?: string; // backend SKU id (cart, flash sale, stock)
}

export interface SizeMeasurement {
  size: SizeCode;
  heightCm: string;
  weightKg: string;
  chestOrWaistCm: string;
  lengthCm: string;
}

export interface ModelInfo {
  gender: "nam" | "nu";
  heightCm: number;
  weightKg: number;
  measurements: string;
  wearingSize: SizeCode;
  note?: string;
}

export interface CareInstruction {
  code: "wash" | "bleach" | "dry" | "iron" | "softener";
  label: string;
  detail: string;
}

export interface ProductFaqItem {
  question: string;
  answer: string;
}

export interface Product {
  id: string;
  backendId?: string; // backend product id when loaded from the gateway
  slug: string;
  name: string;
  shortName: string;
  categorySlug: CategorySlug | ApparelLeafCategorySlug;
  categoryName: string;
  shopId: string;
  gender: GenderCode;
  price: number; // integer VND
  maxPrice?: number; // integer VND when variants have different prices
  originalPrice?: number; // integer VND when discounted
  image: string;
  onModelImage?: string;
  gallery: string[];
  colors: ProductColor[];
  sizes: SizeCode[];
  skus: ProductSku[];
  fabric: string;
  gsm: number;
  fit: string;
  origin: string;
  careGuide: string[];
  highlights: string[];
  description: string;
  sizeChart: SizeMeasurement[];
  isFlashSale?: boolean;
  isNew?: boolean;
  // Wave 2 rich metadata (optional for backward compatibility with Seller product creation)
  material?: MaterialCode;
  materialLabel?: string;
  fitType?: FitCode;
  occasion?: OccasionCode[];
  sport?: SportCode[];
  fabricFeatures?: FabricFeatureCode[];
  pattern?: PatternCode;
  badges?: ProductBadge[];
  isCombo?: boolean;
  isPack?: boolean;
  bundleIds?: string[];
  returnEligible?: boolean;
  returnExclusionReason?: string;
  slaText?: string;
  maxPerOrder?: number;
  modelInfo?: ModelInfo[];
  careInstructions?: CareInstruction[];
  hasVideo?: boolean;
  videoUrl?: string;
  videoPoster?: string;
  faqs?: ProductFaqItem[];
  wishlistCount?: number;
  salesRank?: number;
  ratingAvgX100?: number;
  createdAt?: string;
  shopSizeChart?: ShopSizeChartKind;
  collectionSlugs?: string[];
}

export const GENDER_LABELS: Record<GenderCode, string> = {
  nam: "Nam",
  nu: "Nữ",
  unisex: "Unisex",
};

export const MATERIAL_LABELS: Record<MaterialCode, string> = {
  "cotton-compact": "Cotton Compact 220gsm",
  "cotton-heavy": "Cotton Heavyweight 260gsm",
  "polyester-dryfit": "Polyester Dry-Fit tái chế",
  "pique-cotton": "Cotton Pique mắt chim",
  "viscose-knit": "Viscose dệt kim mịn",
  "cotton-twill": "Cotton Twill co giãn",
  "polyamide-active": "Polyamide 4 chiều",
  "linen-cotton": "Linen pha Cotton",
  "french-terry": "Nỉ chân cua 320gsm",
  "nylon-tech": "Nylon Tech trượt nước",
  modal: "Sợi gỗ sồi Modal",
  bamboo: "Sợi tre Bamboo",
  "nylon-ripstop": "Nylon Ripstop chắn gió",
};

export const FIT_LABELS: Record<FitCode, string> = {
  slim: "Ôm gọn (Slim / Tapered)",
  regular: "Vừa vặn (Regular)",
  relaxed: "Thoải mái (Relaxed)",
  oversize: "Rộng vai (Oversize)",
  athletic: "Vận động (Athletic)",
};

export const OCCASION_LABELS: Record<OccasionCode, string> = {
  "hang-ngay": "Mặc hằng ngày",
  "cong-so": "Công sở gọn gàng",
  "the-thao": "Thể thao & vận động",
  "du-lich": "Du lịch & dã ngoại",
  "mac-nha": "Mặc nhà thoải mái",
};

export const SPORT_LABELS: Record<SportCode, string> = {
  "chay-bo": "Chạy bộ",
  gym: "Tập gym",
  "cau-long": "Cầu lông",
  "di-bo": "Đi bộ hằng ngày",
  "dap-xe": "Đạp xe",
};

export const FABRIC_FEATURE_LABELS: Record<FabricFeatureCode, string> = {
  "tham-hut": "Thấm hút mồ hôi",
  "nhanh-kho": "Nhanh khô",
  "co-gian-4-chieu": "Co giãn 4 chiều",
  "it-nhan": "Ít nhăn dễ ủi",
  "khang-mui": "Hạn chế mùi",
  "truot-nuoc": "Trượt nước nhẹ",
  "thoang-khi": "Thoáng khí",
  "giu-form": "Giữ form sau giặt",
};

export const PATTERN_LABELS: Record<PatternCode, string> = {
  tron: "Trơn tối giản",
  gan: "Dệt gân nổi",
  "det-lo": "Dệt lỗ thoáng",
  "phoi-mau": "Bộ nhiều tông",
};

export const BADGE_LABELS: Record<ProductBadge, string> = {
  moi: "Mới",
  "ban-chay": "Bán chạy",
  "pre-order": "Pre-order",
  outlet: "Outlet",
};

export const CATEGORIES: CategoryInfo[] = [
  {
    slug: "ao-thun",
    name: "Áo thun",
    description: "Cotton chải kỹ 220gsm, dry-fit thể thao và dáng rộng ít nhăn.",
    featuredImage: "/models/model-ao-thun-trang.jpg",
    benefitSummary:
      "Từ 145gsm siêu nhẹ tập luyện tới 260gsm đứng vai, cổ bo giữ dáng sau 40 lần giặt.",
    subCategories: [
      {
        slug: "cotton-compact",
        name: "Cotton Compact 220gsm",
        benefit: "Mặt vải mịn, ít xù lông, màu trắng không lộ nội y.",
      },
      {
        slug: "the-thao-dryfit",
        name: "Thể thao Dry-Fit",
        benefit: "Siêu nhẹ 145gsm, khô nhanh trong 45 phút phơi gió.",
      },
      {
        slug: "oversize-260gsm",
        name: "Oversize 260gsm",
        benefit: "Sợi se đôi đứng phom vai xuôi, mặc đẹp cho cả nam và nữ.",
      },
    ],
  },
  {
    slug: "ao-polo",
    name: "Áo polo",
    description: "Cổ dệt giữ form, vải pique thoáng khí và dệt kim mịn công sở.",
    featuredImage: "/models/model-polo-xanh-da.jpg",
    benefitSummary: "Cổ dệt rib 1:1 không quăn mép, thoáng khí cả ngày làm việc và gặp gỡ đối tác.",
    subCategories: [
      {
        slug: "polo-pique",
        name: "Polo Pique mắt chim",
        benefit: "Rãnh dệt thoáng khí, ít nhăn khi ngồi văn phòng nhiều giờ.",
      },
      {
        slug: "polo-det-kim",
        name: "Polo dệt kim mịn",
        benefit: "Sợi Viscose rủ nhẹ, thay thế sơ mi gọn gàng cho tiết trời mát.",
      },
    ],
  },
  {
    slug: "ao-khoac",
    name: "Áo khoác",
    description: "Áo khoác gió nhẹ gấp gọn, vải Ripstop trượt nước nhẹ cho di chuyển hằng ngày.",
    featuredImage: "/models/model-ao-khoac-gio.jpg",
    benefitSummary:
      "Nylon Ripstop trượt nước PFC-free, nặng chỉ 210g gấp gọn vào túi áo mang theo balo.",
    subCategories: [
      {
        slug: "ao-khoac-gio",
        name: "Áo khoác gió gấp gọn",
        benefit: "Ripstop trượt nước PFC-free, nặng chỉ 210g mang gọn trong balo.",
      },
    ],
  },
  {
    slug: "quan-short",
    name: "Quần short",
    description: "Short mặc hằng ngày, chạy bộ 5 inch và lanh pha mát nhẹ.",
    featuredImage: "/models/model-short-daily-be.jpg",
    benefitSummary: "Ba độ dài 5-7 inch chuẩn tỷ lệ chân, cạp giấu dây rút và túi sâu an toàn.",
    subCategories: [
      {
        slug: "short-daily",
        name: "Short Daily 7 inch",
        benefit: "Cotton twill co giãn nhẹ, túi sâu giữ điện thoại chắc chắn.",
      },
      {
        slug: "short-chay-bo",
        name: "Short chạy bộ 5 inch",
        benefit: "Vải polyamide 118gsm xẻ tà, túi khóa kéo sau lưng.",
      },
      {
        slug: "short-linen",
        name: "Short Linen pha Cotton",
        benefit: "Vân lanh mát nhẹ cho ngày nắng trên 35 độ và du lịch.",
      },
    ],
  },
  {
    slug: "quan-jogger",
    name: "Quần jogger",
    description: "Nỉ chân cua 320gsm và vải co giãn 4 chiều cho di chuyển hằng ngày.",
    featuredImage: "/models/model-jogger-terry-xam.jpg",
    benefitSummary: "Giữ phom gối không phồng, bo cổ chân gọn gàng và túi khóa kéo chìm.",
    subCategories: [
      {
        slug: "jogger-terry",
        name: "Jogger Nỉ chân cua",
        benefit: "320gsm dệt vòng thoáng khí, không bí nóng như nỉ cào bông.",
      },
      {
        slug: "jogger-tech",
        name: "Jogger vải kỹ thuật",
        benefit: "Trượt nước nhẹ, co giãn 4 chiều gọn gàng khi đi công tác.",
      },
    ],
  },
  {
    slug: "do-lot",
    name: "Đồ lót",
    description: "Combo 3 chiếc sợi modal và sợi tre kháng mùi, cạp phẳng không hằn.",
    featuredImage: "/models/model-mac-nha-modal.jpg",
    benefitSummary: "Đường may phẳng Flatlock không cộm, tem ép nhiệt và sợi gỗ/tre thoáng mát.",
    subCategories: [
      {
        slug: "boxer-modal",
        name: "Boxer sợi Modal",
        benefit: "Hút ẩm tốt hơn 50% so với cotton thường, không cuộn ống.",
      },
      {
        slug: "brief-tre",
        name: "Brief sợi tre",
        benefit: "Nhẹ mát thoáng đùi, hạn chế mùi suốt ngày vận động.",
      },
    ],
  },
  {
    slug: "tat-phu-kien",
    name: "Tất & phụ kiện",
    description: "Combo tất cotton gân cổ trung công sở và tất thể thao cổ thấp vận động.",
    featuredImage: "/models/model-tat-co-trung.jpg",
    benefitSummary:
      "Tất nối mũi liền mạch, đệm gót dày thoáng khí kèm chính sách bù lẻ chiếc thất lạc.",
    subCategories: [
      {
        slug: "tat-co-trung",
        name: "Tất cổ trung công sở",
        benefit: "Đệm gót dày hơn 20%, giữ cổ chắc không tụt gót.",
      },
      {
        slug: "tat-the-thao",
        name: "Tất thể thao cổ thấp",
        benefit: "Lưới thoáng mu bàn chân, có gờ bảo vệ gót giày.",
      },
    ],
  },
];

const TOP_SIZE_CHART: SizeMeasurement[] = [
  { size: "S", heightCm: "160-166", weightKg: "52-59", chestOrWaistCm: "94", lengthCm: "67" },
  { size: "M", heightCm: "166-172", weightKg: "60-67", chestOrWaistCm: "100", lengthCm: "69" },
  { size: "L", heightCm: "172-177", weightKg: "68-75", chestOrWaistCm: "106", lengthCm: "71" },
  { size: "XL", heightCm: "177-182", weightKg: "76-83", chestOrWaistCm: "112", lengthCm: "73" },
  { size: "2XL", heightCm: "182-188", weightKg: "84-92", chestOrWaistCm: "118", lengthCm: "75" },
];

const BOTTOM_SIZE_CHART: SizeMeasurement[] = [
  { size: "S", heightCm: "160-166", weightKg: "52-59", chestOrWaistCm: "72-76", lengthCm: "44" },
  { size: "M", heightCm: "166-172", weightKg: "60-67", chestOrWaistCm: "77-81", lengthCm: "46" },
  { size: "L", heightCm: "172-177", weightKg: "68-75", chestOrWaistCm: "82-86", lengthCm: "48" },
  { size: "XL", heightCm: "177-182", weightKg: "76-83", chestOrWaistCm: "87-92", lengthCm: "50" },
  { size: "2XL", heightCm: "182-188", weightKg: "84-92", chestOrWaistCm: "93-98", lengthCm: "51" },
];

const JOGGER_SIZE_CHART: SizeMeasurement[] = [
  { size: "S", heightCm: "160-166", weightKg: "52-59", chestOrWaistCm: "72-76", lengthCm: "94" },
  { size: "M", heightCm: "166-172", weightKg: "60-67", chestOrWaistCm: "77-81", lengthCm: "96" },
  { size: "L", heightCm: "172-177", weightKg: "68-75", chestOrWaistCm: "82-86", lengthCm: "98" },
  { size: "XL", heightCm: "177-182", weightKg: "76-83", chestOrWaistCm: "87-92", lengthCm: "100" },
  { size: "2XL", heightCm: "182-188", weightKg: "84-92", chestOrWaistCm: "93-98", lengthCm: "102" },
];

const UNDERWEAR_SIZE_CHART: SizeMeasurement[] = [
  { size: "S", heightCm: "158-166", weightKg: "50-58", chestOrWaistCm: "70-75", lengthCm: "24" },
  { size: "M", heightCm: "166-172", weightKg: "59-67", chestOrWaistCm: "76-82", lengthCm: "25" },
  { size: "L", heightCm: "172-178", weightKg: "68-76", chestOrWaistCm: "83-89", lengthCm: "26" },
  { size: "XL", heightCm: "178-184", weightKg: "77-85", chestOrWaistCm: "90-96", lengthCm: "27" },
  { size: "2XL", heightCm: "184-190", weightKg: "86-95", chestOrWaistCm: "97-104", lengthCm: "28" },
];

const SOCK_SIZE_CHART: SizeMeasurement[] = [
  {
    size: "M",
    heightCm: "Cỡ giày 38-41",
    weightKg: "24-26 cm bàn chân",
    chestOrWaistCm: "Co giãn 4 chiều",
    lengthCm: "16",
  },
  {
    size: "L",
    heightCm: "Cỡ giày 42-45",
    weightKg: "26,5-29 cm bàn chân",
    chestOrWaistCm: "Co giãn 4 chiều",
    lengthCm: "18",
  },
];

const COTTON_CARE: CareInstruction[] = [
  {
    code: "wash",
    label: "Giặt mát <= 30°C",
    detail: "Lộn trái sản phẩm, chọn chu trình giặt nhẹ.",
  },
  { code: "bleach", label: "Không tẩy clo", detail: "Tránh chất tẩy mạnh làm xơ bề mặt sợi bông." },
  {
    code: "dry",
    label: "Phơi râm thoáng gió",
    detail: "Tránh sấy nóng trên 60°C để giữ độ đứng cổ.",
  },
  { code: "iron", label: "Là hơi mức vừa", detail: "Ủi mặt trái dưới 150°C nếu cần phẳng nhanh." },
];

const SPORT_CARE: CareInstruction[] = [
  { code: "wash", label: "Giặt nước lạnh", detail: "Giặt sớm sau buổi tập để giữ sợi thoáng khí." },
  {
    code: "softener",
    label: "Không dùng nước xả",
    detail: "Nước xả vải làm giảm tốc độ thoát mồ hôi.",
  },
  {
    code: "bleach",
    label: "Không dùng thuốc tẩy",
    detail: "Bảo vệ cấu trúc elastane co giãn 4 chiều.",
  },
  {
    code: "dry",
    label: "Phơi gió tự khô",
    detail: "Vải khô sau 45 phút, không sấy nhiệt hay là trực tiếp.",
  },
];

const KNIT_CARE: CareInstruction[] = [
  {
    code: "wash",
    label: "Cho vào túi giặt lưới",
    detail: "Giặt chế độ len/mỏng với nước mát dưới 30°C.",
  },
  {
    code: "bleach",
    label: "Không vắt xoắn mạnh",
    detail: "Ép nhẹ nước để sợi dệt kim không giãn dài.",
  },
  { code: "dry", label: "Phơi phẳng trên lưới", detail: "Giữ đúng chiều dài thân áo và bờ vai." },
  {
    code: "iron",
    label: "Hấp hơi nhiệt thấp",
    detail: "Chỉ dùng bàn là hơi nước cách mặt vải 2 cm.",
  },
];

function buildSkus(
  prefix: string,
  colors: ProductColor[],
  sizes: SizeCode[],
  price: number,
  stockMatrix: Record<string, Record<string, number>>
): ProductSku[] {
  const skus: ProductSku[] = [];
  for (const color of colors) {
    for (const size of sizes) {
      const stock = stockMatrix[color.code]?.[size] ?? 12;
      skus.push({
        skuCode: `${prefix}-${color.code.toUpperCase()}-${size}`,
        colorCode: color.code,
        size,
        stock,
        price,
      });
    }
  }
  return skus;
}

const ALL_SIZES: SizeCode[] = ["S", "M", "L", "XL", "2XL"];

export const PRODUCTS: Product[] = [
  // 1. Áo thun cotton trắng
  {
    id: "prod-at-trang",
    slug: "ao-thun-cotton-compact-trang",
    name: "Áo thun Cotton Compact 220gsm Trắng",
    shortName: "Áo thun Cotton Trắng",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 179000,
    originalPrice: 219000,
    image: "/products/ao-thun-cotton-trang.png",
    onModelImage: "/models/model-ao-thun-trang.jpg",
    gallery: [
      "/products/ao-thun-cotton-trang.png",
      "/models/model-ao-thun-trang.jpg",
      "/products/ao-thun-cotton-xam-da.png",
      "/products/ao-thun-cotton-xanh-than.png",
      "/atmosphere/cotton-jersey-drape.webp",
    ],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f6f7",
        image: "/products/ao-thun-cotton-trang.png",
      },
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#9aa5ac",
        image: "/products/ao-thun-cotton-xam-da.png",
      },
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#283947",
        image: "/products/ao-thun-cotton-xanh-than.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT01",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f6f7",
          image: "/products/ao-thun-cotton-trang.png",
        },
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#9aa5ac",
          image: "/products/ao-thun-cotton-xam-da.png",
        },
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#283947",
          image: "/products/ao-thun-cotton-xanh-than.png",
        },
      ],
      ALL_SIZES,
      179000,
      {
        trang: { S: 18, M: 34, L: 26, XL: 14, "2XL": 3 },
        xamda: { S: 12, M: 22, L: 19, XL: 9, "2XL": 4 },
        xanhthan: { S: 10, M: 25, L: 15, XL: 7, "2XL": 0 },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit gọn vai",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, lộn trái áo trước khi giặt.",
      "Không dùng chất tẩy có clo để giữ sợi bông mềm và bền màu.",
      "Phơi nơi thoáng mát, tránh sấy nhiệt cao trên 60 độ C.",
    ],
    highlights: [
      "Sợi cotton chải kỹ hạn chế xù lông sau 40 lần giặt.",
      "Bo cổ bản 2,2 cm pha spandex giữ cổ áo không bai giãn.",
      "Định lượng 220gsm đủ dày để không lộ nội y với màu trắng.",
    ],
    description:
      "Mẫu áo thun cơ bản được Xưởng Dệt Bạch Đằng hoàn thiện định lượng 220gsm, cân bằng giữa độ đứng dáng và sự thoáng mát cho thời tiết Việt Nam.",
    sizeChart: TOP_SIZE_CHART,
    isFlashSale: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-xamda", "prod-dolot-boxer", "prod-short-daily"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 96 cm",
        wearingSize: "L",
        note: "Mặc vừa gọn vai, dài ngang hông",
      },
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 52,
        measurements: "Ngực 82 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
        note: "Mặc thoải mái vừa vai, dễ sơ vin",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: true,
    videoUrl: "/atmosphere/jacquard-loom-loop.webm",
    videoPoster: "/atmosphere/jacquard-loom-poster.jpg",
    faqs: [
      {
        question: "Áo trắng 220gsm có bị mỏng lộ bên trong không?",
        answer:
          "Vải dệt Compact 220gsm dày hơn khoảng 25% so với áo thun 175gsm thông thường, giữ độ kín đáo tốt ngay cả dưới ánh nắng mạnh.",
      },
      {
        question: "Giặt máy nhiều lần cổ áo có bị giãn không?",
        answer:
          "Bo cổ bản 2,2 cm pha 5% spandex và may dây xương cá sau gáy giúp ổn định vòng cổ sau hơn 40 chu kỳ giặt.",
      },
    ],
    wishlistCount: 318,
    salesRank: 1,
    createdAt: "2026-09-12T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 2. Áo thun cotton xám đá
  {
    id: "prod-at-xamda",
    slug: "ao-thun-cotton-compact-xam-da",
    name: "Áo thun Cotton Compact 220gsm Xám đá",
    shortName: "Áo thun Cotton Xám đá",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 189000,
    image: "/products/ao-thun-cotton-xam-da.png",
    onModelImage: "/models/model-ao-thun-xam-da.jpg",
    gallery: [
      "/products/ao-thun-cotton-xam-da.png",
      "/models/model-ao-thun-xam-da.jpg",
      "/products/ao-thun-cotton-trang.png",
      "/products/ao-thun-cotton-xanh-than.png",
      "/atmosphere/cotton-jersey-weave.webp",
    ],
    colors: [
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#9aa5ac",
        image: "/products/ao-thun-cotton-xam-da.png",
      },
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f6f7",
        image: "/products/ao-thun-cotton-trang.png",
      },
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#283947",
        image: "/products/ao-thun-cotton-xanh-than.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT02",
      [
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#9aa5ac",
          image: "/products/ao-thun-cotton-xam-da.png",
        },
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f6f7",
          image: "/products/ao-thun-cotton-trang.png",
        },
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#283947",
          image: "/products/ao-thun-cotton-xanh-than.png",
        },
      ],
      ALL_SIZES,
      189000,
      {
        xamda: { S: 15, M: 28, L: 24, XL: 11, "2XL": 6 },
        trang: { S: 14, M: 20, L: 18, XL: 8, "2XL": 5 },
        xanhthan: { S: 9, M: 17, L: 14, XL: 6, "2XL": 2 },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt cùng quần áo sáng hoặc trung tính dưới 30 độ C.",
      "Là hơi ở nhiệt độ trung bình, không là trực tiếp quá lâu trên cổ áo.",
    ],
    highlights: [
      "Tông xám đá trung tính ít lộ vết mồ hôi và dễ phối quần short, jogger.",
      "Đường may vai gia cố dây xương cá chống dão vai khi treo móc.",
    ],
    description:
      "Phiên bản màu xám đá lạnh nhuộm hoạt tính bền màu, phù hợp mặc đi làm thường nhật hoặc làm lớp áo lót dưới áo khoác gió.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "mac-nha"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-short-linen", "prod-aokhoac-gio"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 53,
        measurements: "Ngực 83 · Eo 65 · Mông 91 cm",
        wearingSize: "S",
        note: "Dáng vừa vặn tôn vai, chất mềm thoáng",
      },
      {
        gender: "nam",
        heightCm: 172,
        weightKg: 66,
        measurements: "Ngực 94 · Eo 78 · Mông 93 cm",
        wearingSize: "M",
        note: "Phom gọn gàng mặc hằng ngày",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu xám đá có bị phai màu khi giặt chung đồ trắng không?",
        answer:
          "Vải được nhuộm hoạt tính và cố định màu tại xưởng nên rất bền sắc, vẫn khuyến nghị lộn trái khi giặt máy.",
      },
    ],
    wishlistCount: 214,
    salesRank: 5,
    createdAt: "2026-09-20T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 3. Áo thun cotton xanh than
  {
    id: "prod-at-xanhthan",
    slug: "ao-thun-cotton-compact-xanh-than",
    name: "Áo thun Cotton Compact 220gsm Xanh than",
    shortName: "Áo thun Xanh than",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 189000,
    originalPrice: 229000,
    image: "/products/ao-thun-cotton-xanh-than.png",
    onModelImage: "/models/model-ao-thun-xanh-than.jpg",
    gallery: [
      "/products/ao-thun-cotton-xanh-than.png",
      "/models/model-ao-thun-xanh-than.jpg",
      "/products/ao-thun-cotton-xam-da.png",
      "/atmosphere/cotton-twill-slate.jpg",
    ],
    colors: [
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#283947",
        image: "/products/ao-thun-cotton-xanh-than.png",
      },
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#9aa5ac",
        image: "/products/ao-thun-cotton-xam-da.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT03",
      [
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#283947",
          image: "/products/ao-thun-cotton-xanh-than.png",
        },
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#9aa5ac",
          image: "/products/ao-thun-cotton-xam-da.png",
        },
      ],
      ALL_SIZES,
      189000,
      {
        xanhthan: { S: 11, M: 21, L: 29, XL: 16, "2XL": 5 },
        xamda: { S: 8, M: 16, L: 14, XL: 7, "2XL": 4 },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt riêng ở lần đầu để ổn định sắc nhuộm đậm.",
      "Phơi mặt trái nơi râm mát tránh bạc màu do nắng gắt.",
    ],
    highlights: [
      "Màu xanh than sâu tạo cảm giác gọn người, phù hợp nhiều vóc dáng.",
      "Xử lý enzyme làm mượt bề mặt vải, chạm mát ngay khi mặc.",
    ],
    description:
      "Áo thun cổ tròn màu xanh than sẫm giữ độ sắc nét sau nhiều chu kỳ giặt, phối gọn với quần short be hoặc jogger xám.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "giu-form", "thoang-khi"],
    pattern: "tron",
    badges: ["outlet"],
    isCombo: false,
    bundleIds: ["prod-short-daily", "prod-jogger-terry", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 74,
        measurements: "Ngực 98 · Eo 82 · Mông 97 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo màu tối có dễ bám bụi vải không?",
        answer:
          "Vải cotton chải kỹ đã cắt lông thừa bằng xử lý enzyme nên bề mặt mịn và ít bám xơ hơn cotton thường.",
      },
    ],
    wishlistCount: 156,
    salesRank: 9,
    createdAt: "2026-08-18T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "san-outlet"],
  },

  // 4. Áo thun dry-fit cổ vịt
  {
    id: "prod-at-dryfit",
    slug: "ao-thun-the-thao-dryfit-xanh-co-vit",
    name: "Áo thun Thể thao Dry-Fit Xanh cổ vịt",
    shortName: "Áo thun Dry-Fit Cổ vịt",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 159000,
    originalPrice: 199000,
    image: "/products/ao-thun-dryfit-co-vit.png",
    onModelImage: "/models/model-ao-thun-dryfit.jpg",
    gallery: [
      "/products/ao-thun-dryfit-co-vit.png",
      "/models/model-ao-thun-dryfit.jpg",
      "/products/ao-thun-oversize-than-chi.png",
    ],
    colors: [
      {
        code: "covit",
        name: "Xanh cổ vịt",
        hex: "#0d7480",
        image: "/products/ao-thun-dryfit-co-vit.png",
      },
      {
        code: "thanchi",
        name: "Than chì",
        hex: "#353d42",
        image: "/products/ao-thun-oversize-than-chi.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF04",
      [
        {
          code: "covit",
          name: "Xanh cổ vịt",
          hex: "#0d7480",
          image: "/products/ao-thun-dryfit-co-vit.png",
        },
        {
          code: "thanchi",
          name: "Than chì",
          hex: "#353d42",
          image: "/products/ao-thun-oversize-than-chi.png",
        },
      ],
      ALL_SIZES,
      159000,
      {
        covit: { S: 16, M: 30, L: 28, XL: 18, "2XL": 7 },
        thanchi: { S: 0, M: 19, L: 20, XL: 12, "2XL": 4 },
      }
    ),
    fabric: "88% Polyester tái chế Micro-mesh, 12% Elastane",
    gsm: 145,
    fit: "Athletic fit ôm vừa",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh ngay sau buổi tập, không dùng nước xả làm bít sợi thoáng khí.",
      "Vải tự khô sau khoảng 45 phút phơi gió.",
    ],
    highlights: [
      "Cấu trúc dệt lỗ thoáng siêu nhỏ tản nhiệt nhanh khi chạy bộ và tập gym.",
      "Đường may chập phẳng ở nách hạn chế cọ xát da khi vận động dài.",
    ],
    description:
      "Áo thun vận động siêu nhẹ 145gsm từ Kho Basic Sài Gòn, thấm hút và khô nhanh cho các buổi chạy bộ sáng hoặc tập cường độ cao.",
    sizeChart: TOP_SIZE_CHART,
    isFlashSale: true,
    isNew: true,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["nhanh-kho", "thoang-khi", "co-gian-4-chieu", "khang-mui"],
    pattern: "det-lo",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-run", "prod-tat-cothap", "prod-aokhoac-gio"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 69,
        measurements: "Ngực 96 · Eo 79 · Mông 95 cm",
        wearingSize: "L",
        note: "Ôm gọn cơ thể khi chạy bộ",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: true,
    videoUrl: "/atmosphere/jacquard-loom-loop.webm",
    videoPoster: "/atmosphere/jacquard-loom-poster.jpg",
    faqs: [
      {
        question: "Áo chạy bộ 145gsm có bị dính lưng khi ra nhiều mồ hôi không?",
        answer:
          "Bề mặt dệt micro-mesh tạo khoảng hở nhỏ giúp thoát hơi ẩm nhanh, giảm hẳn cảm giác bết dính khi chạy ngoài trời.",
      },
    ],
    wishlistCount: 274,
    salesRank: 2,
    createdAt: "2026-11-08T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 5. Áo thun oversize than chì
  {
    id: "prod-at-oversize",
    slug: "ao-thun-oversize-heavyweight-than-chi",
    name: "Áo thun Oversize 260gsm Than chì",
    shortName: "Áo thun Oversize Than chì",
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 239000,
    image: "/products/ao-thun-oversize-than-chi.png",
    onModelImage: "/models/model-ao-thun-oversize.jpg",
    gallery: [
      "/products/ao-thun-oversize-than-chi.png",
      "/models/model-ao-thun-oversize.jpg",
      "/products/ao-thun-cotton-trang.png",
      "/atmosphere/cotton-jersey-weave.webp",
    ],
    colors: [
      {
        code: "thanchi",
        name: "Than chì",
        hex: "#353d42",
        image: "/products/ao-thun-oversize-than-chi.png",
      },
      {
        code: "trang",
        name: "Trắng ngà lạnh",
        hex: "#f4f6f7",
        image: "/products/ao-thun-cotton-trang.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-OS05",
      [
        {
          code: "thanchi",
          name: "Than chì",
          hex: "#353d42",
          image: "/products/ao-thun-oversize-than-chi.png",
        },
        {
          code: "trang",
          name: "Trắng ngà lạnh",
          hex: "#f4f6f7",
          image: "/products/ao-thun-cotton-trang.png",
        },
      ],
      ALL_SIZES,
      239000,
      {
        thanchi: { S: 14, M: 24, L: 21, XL: 13, "2XL": 5 },
        trang: { S: 9, M: 15, L: 12, XL: 6, "2XL": 0 },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize vai xuôi thoải mái",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt máy vòng quay thấp, phơi ngang thân áo để giữ dáng vai rộng.",
      "Không sấy khô nhiệt cao để giữ độ dày và cấu trúc sợi bông.",
    ],
    highlights: [
      "Vải 260gsm đứng phom rõ rệt nhưng mặt trong vẫn thoáng da.",
      "Dáng unisex cho cả nam và nữ mặc rộng thoải mái.",
    ],
    description:
      "Chiếc áo thun phom rộng dày dặn dành cho người thích độ rủ chắc tay, cổ tròn cao 2,5 cm giúp tổng thể gọn gàng không luộm thuộm.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-short-daily", "prod-jogger-terry"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 72,
        measurements: "Ngực 96 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
        note: "Vai xuôi rộng thoải mái đúng chuẩn oversize",
      },
      {
        gender: "nu",
        heightCm: 162,
        weightKg: 50,
        measurements: "Ngực 81 · Eo 63 · Mông 89 cm",
        wearingSize: "S",
        note: "Mặc rộng giấu quần nhẹ hoặc phối quần short",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Vải 260gsm mặc mùa hè miền Nam có nóng không?",
        answer:
          "Áo dệt 100% cotton sợi se đôi thoáng khí, phom rộng giúp gió lưu thông tốt quanh thân áo nên vẫn dễ chịu.",
      },
    ],
    wishlistCount: 192,
    salesRank: 7,
    createdAt: "2026-11-12T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 6. Áo polo pique kem
  {
    id: "prod-polo-kem",
    slug: "ao-polo-pique-cotton-kem-nhat",
    name: "Áo Polo Pique Cotton Kem nhạt",
    shortName: "Áo Polo Pique Kem",
    categorySlug: "ao-polo",
    categoryName: "Áo polo",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 289000,
    originalPrice: 339000,
    image: "/products/ao-polo-pique-kem.png",
    onModelImage: "/models/model-polo-kem.jpg",
    gallery: [
      "/products/ao-polo-pique-kem.png",
      "/models/model-polo-kem.jpg",
      "/products/ao-polo-pique-xanh-da.png",
      "/products/ao-polo-det-kim-den.png",
      "/atmosphere/cotton-jersey-drape.webp",
    ],
    colors: [
      { code: "kem", name: "Kem nhạt", hex: "#e5e3dc", image: "/products/ao-polo-pique-kem.png" },
      {
        code: "xanhda",
        name: "Xanh đá",
        hex: "#627d8b",
        image: "/products/ao-polo-pique-xanh-da.png",
      },
      { code: "den", name: "Đen than", hex: "#20282e", image: "/products/ao-polo-det-kim-den.png" },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL06",
      [
        { code: "kem", name: "Kem nhạt", hex: "#e5e3dc", image: "/products/ao-polo-pique-kem.png" },
        {
          code: "xanhda",
          name: "Xanh đá",
          hex: "#627d8b",
          image: "/products/ao-polo-pique-xanh-da.png",
        },
        {
          code: "den",
          name: "Đen than",
          hex: "#20282e",
          image: "/products/ao-polo-det-kim-den.png",
        },
      ],
      ALL_SIZES,
      289000,
      {
        kem: { S: 9, M: 19, L: 23, XL: 11, "2XL": 4 },
        xanhda: { S: 8, M: 16, L: 18, XL: 9, "2XL": 3 },
        den: { S: 7, M: 14, L: 12, XL: 8, "2XL": 2 },
      }
    ),
    fabric: "62% Cotton chải kỹ, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit công sở",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cài cúc áo trước khi giặt máy để giữ nẹp cổ thẳng.",
      "Phơi trên móc vai bản rộng, tránh vắt xoắn mạnh.",
    ],
    highlights: [
      "Dệt mắt chim pique tạo rãnh lưu thông khí trên bề mặt da.",
      "Cổ dệt rib 1:1 chống quăn mép sau nhiều lần giặt.",
    ],
    description:
      "Áo polo công sở lịch sự với hai nút đồng màu tối giản, màu kem nhạt sáng da dễ phối quần tây hoặc quần short linen.",
    sizeChart: TOP_SIZE_CHART,
    isFlashSale: true,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-polo-xanhda", "prod-dolot-brief"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
        note: "Vừa vai công sở, nẹp cổ đứng phẳng",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: true,
    videoUrl: "/atmosphere/jacquard-loom-loop.webm",
    videoPoster: "/atmosphere/jacquard-loom-poster.jpg",
    faqs: [
      {
        question: "Nẹp cổ áo polo pique có cần ủi mỗi sáng không?",
        answer:
          "Vải pha 35% sợi thoáng khí giảm nhăn tốt; chỉ cần giũ phẳng và cài nút trên cùng khi phơi là cổ áo giữ nếp gọn.",
      },
    ],
    wishlistCount: 249,
    salesRank: 3,
    createdAt: "2026-10-02T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 7. Áo polo pique xanh đá
  {
    id: "prod-polo-xanhda",
    slug: "ao-polo-pique-cotton-xanh-da",
    name: "Áo Polo Pique Cotton Xanh đá",
    shortName: "Áo Polo Xanh đá",
    categorySlug: "ao-polo",
    categoryName: "Áo polo",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 299000,
    image: "/products/ao-polo-pique-xanh-da.png",
    onModelImage: "/models/model-polo-xanh-da.jpg",
    gallery: [
      "/products/ao-polo-pique-xanh-da.png",
      "/models/model-polo-xanh-da.jpg",
      "/products/ao-polo-pique-kem.png",
      "/atmosphere/cotton-twill-slate.jpg",
    ],
    colors: [
      {
        code: "xanhda",
        name: "Xanh đá",
        hex: "#627d8b",
        image: "/products/ao-polo-pique-xanh-da.png",
      },
      { code: "kem", name: "Kem nhạt", hex: "#e5e3dc", image: "/products/ao-polo-pique-kem.png" },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL07",
      [
        {
          code: "xanhda",
          name: "Xanh đá",
          hex: "#627d8b",
          image: "/products/ao-polo-pique-xanh-da.png",
        },
        { code: "kem", name: "Kem nhạt", hex: "#e5e3dc", image: "/products/ao-polo-pique-kem.png" },
      ],
      ALL_SIZES,
      299000,
      {
        xanhda: { S: 11, M: 24, L: 20, XL: 15, "2XL": 5 },
        kem: { S: 8, M: 13, L: 14, XL: 7, "2XL": 3 },
      }
    ),
    fabric: "62% Cotton chải kỹ, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nước mát dưới 30 độ C, lộn trái sản phẩm.",
      "Là hơi ở mức nhiệt vừa để nẹp cúc phẳng gọn.",
    ],
    highlights: [
      "Tông xanh đá đặc trưng dịu mắt, ít nhăn khi ngồi làm việc cả ngày.",
      "Xẻ tà hai bên lót băng cotton mềm không cấn hông.",
    ],
    description:
      "Mẫu polo sắc xanh đá trầm của Sợi Tự Nhiên Đà Nẵng, đáp ứng gọn gàng cả ngày làm việc văn phòng lẫn buổi gặp gỡ cuối tuần.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: [],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form"],
    pattern: "det-lo",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-polo-kem"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Độ dày 215gsm có thích hợp mặc quanh năm không?",
        answer:
          "Định lượng 215gsm dệt mắt chim thoáng khí phù hợp khí hậu nóng ẩm lẫn văn phòng máy lạnh.",
      },
    ],
    wishlistCount: 143,
    salesRank: 10,
    createdAt: "2026-10-10T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 8. Áo polo dệt kim đen
  {
    id: "prod-polo-detkim",
    slug: "ao-polo-det-kim-min-den-than",
    name: "Áo Polo Dệt kim mịn Đen than",
    shortName: "Áo Polo Dệt kim Đen",
    categorySlug: "ao-polo",
    categoryName: "Áo polo",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 369000,
    image: "/products/ao-polo-det-kim-den.png",
    onModelImage: "/models/model-polo-det-kim-den.jpg",
    gallery: [
      "/products/ao-polo-det-kim-den.png",
      "/models/model-polo-det-kim-den.jpg",
      "/products/ao-polo-pique-xanh-da.png",
      "/atmosphere/cotton-jersey-weave.webp",
    ],
    colors: [
      { code: "den", name: "Đen than", hex: "#20282e", image: "/products/ao-polo-det-kim-den.png" },
      {
        code: "xanhda",
        name: "Xanh đá",
        hex: "#627d8b",
        image: "/products/ao-polo-pique-xanh-da.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK08",
      [
        {
          code: "den",
          name: "Đen than",
          hex: "#20282e",
          image: "/products/ao-polo-det-kim-den.png",
        },
        {
          code: "xanhda",
          name: "Xanh đá",
          hex: "#627d8b",
          image: "/products/ao-polo-pique-xanh-da.png",
        },
      ],
      ALL_SIZES,
      369000,
      {
        den: { S: 6, M: 16, L: 18, XL: 10, "2XL": 3 },
        xanhda: { S: 5, M: 10, L: 11, XL: 0, "2XL": 2 },
      }
    ),
    fabric: "70% Viscose sợi mảnh, 30% Nylon chống nhăn",
    gsm: 245,
    fit: "Tailored fit ôm gọn vai",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ len/mỏng.",
      "Phơi phẳng trên mặt lưới để sợi dệt kim không bị kéo dài.",
    ],
    highlights: [
      "Mặt sợi dệt kim mịn rủ nhẹ, tạo vẻ chỉn chu thay thế sơ mi mùa thu đông.",
      "Cổ mở không cúc thoáng cổ, bo tay và bo gấu dệt liền thân.",
    ],
    description:
      "Dòng polo dệt kim máy phẳng từ Dệt Kim Hà Nội, mềm mịn trên da và giữ độ đứng cổ tốt khi mặc độc lập hoặc mặc trong áo khoác.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich"],
    sport: [],
    fabricFeatures: ["it-nhan", "giu-form", "thoang-khi"],
    pattern: "gan",
    badges: ["moi", "pre-order"],
    isCombo: false,
    bundleIds: ["prod-jogger-tech", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Pre-order giao 3-5 ngày · Kho Hà Nội",
    maxPerOrder: 2,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 54,
        measurements: "Ngực 84 · Eo 65 · Mông 92 cm",
        wearingSize: "S",
        note: "Ôm nhẹ vai, cổ mở gọn thanh lịch",
      },
      {
        gender: "nam",
        heightCm: 174,
        weightKg: 68,
        measurements: "Ngực 95 · Eo 79 · Mông 94 cm",
        wearingSize: "L",
        note: "Form dệt kim ôm gọn nên tăng 1 cỡ nếu thích rộng",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Sản phẩm Pre-order mất bao lâu để giao hàng?",
        answer:
          "Lô dệt kim mới xuất xưởng Dệt Kim Hà Nội sau 2 ngày và giao tới khách trong 3-5 ngày làm việc, vẫn áp dụng đổi trả 7 ngày.",
      },
    ],
    wishlistCount: 188,
    salesRank: 11,
    createdAt: "2026-11-16T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 9. Quần short daily be
  {
    id: "prod-short-daily",
    slug: "quan-short-daily-cotton-7-inch-be",
    name: "Quần Short Daily Cotton 7 inch Be cát",
    shortName: "Quần Short Daily Be",
    categorySlug: "quan-short",
    categoryName: "Quần short",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 249000,
    originalPrice: 289000,
    image: "/products/quan-short-daily-be.png",
    onModelImage: "/models/model-short-daily-be.jpg",
    gallery: [
      "/products/quan-short-daily-be.png",
      "/models/model-short-daily-be.jpg",
      "/products/quan-short-linen-xam-da.png",
      "/atmosphere/cotton-twill-slate.jpg",
    ],
    colors: [
      { code: "be", name: "Be cát", hex: "#d6cec1", image: "/products/quan-short-daily-be.png" },
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#949fa6",
        image: "/products/quan-short-linen-xam-da.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SD09",
      [
        { code: "be", name: "Be cát", hex: "#d6cec1", image: "/products/quan-short-daily-be.png" },
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#949fa6",
          image: "/products/quan-short-linen-xam-da.png",
        },
      ],
      ALL_SIZES,
      249000,
      {
        be: { S: 13, M: 26, L: 22, XL: 14, "2XL": 6 },
        xamda: { S: 9, M: 17, L: 15, XL: 8, "2XL": 3 },
      }
    ),
    fabric: "97% Cotton Twill chải kỹ, 3% Elastane",
    gsm: 235,
    fit: "Ống đứng 7 inch trên gối",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt máy nước mát, kéo khóa túi trước khi giặt.",
      "Phơi kẹp cạp quần để ống quần thẳng tự nhiên.",
    ],
    highlights: [
      "Cạp chun giấu dây rút bên trong gọn gàng khi sơ vin hoặc thả áo.",
      "Hai túi hông sâu giữ điện thoại không rơi khi ngồi xe.",
    ],
    description:
      "Chiếc quần short kaki cotton co giãn nhẹ dài 7 inch trên gối, mặc thoải mái suốt ngày từ đi cà phê đến di chuyển ngoài trời.",
    sizeChart: BOTTOM_SIZE_CHART,
    isFlashSale: true,
    material: "cotton-twill",
    materialLabel: MATERIAL_LABELS["cotton-twill"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-oversize", "prod-at-dryfit", "prod-aokhoac-gio"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Eo 80 · Mông 96 cm",
        wearingSize: "L",
        note: "Ống dài trên gối 3 cm, gọn đùi",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Túi quần short Daily có đựng vừa điện thoại 6,7 inch không?",
        answer:
          "Lòng túi sâu 19 cm có đường may chặn góc giữ điện thoại chắc ngay cả khi ngồi xe máy.",
      },
    ],
    wishlistCount: 203,
    salesRank: 4,
    createdAt: "2026-09-28T08:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 10. Quần short run xám đậm (Outlet, không đổi trả)
  {
    id: "prod-short-run",
    slug: "quan-short-chay-bo-5-inch-xam-dam",
    name: "Quần Short Chạy bộ 5 inch Xám đậm",
    shortName: "Quần Short Run Xám đậm",
    categorySlug: "quan-short",
    categoryName: "Quần short",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 219000,
    originalPrice: 279000,
    image: "/products/quan-short-run-xam-dam.png",
    onModelImage: "/models/model-short-run-xam.jpg",
    gallery: ["/products/quan-short-run-xam-dam.png", "/models/model-short-run-xam.jpg"],
    colors: [
      {
        code: "xamdam",
        name: "Xám đậm",
        hex: "#434c52",
        image: "/products/quan-short-run-xam-dam.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SR10",
      [
        {
          code: "xamdam",
          name: "Xám đậm",
          hex: "#434c52",
          image: "/products/quan-short-run-xam-dam.png",
        },
      ],
      ALL_SIZES,
      219000,
      {
        xamdam: { S: 18, M: 31, L: 27, XL: 16, "2XL": 8 },
      }
    ),
    fabric: "90% Polyamide co giãn 4 chiều, 10% Elastane",
    gsm: 118,
    fit: "Active fit 5 inch xẻ tà",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh, không dùng chất làm mềm vải.",
      "Không là ủi trực tiếp lên vải kỹ thuật.",
    ],
    highlights: [
      "Trọng lượng siêu nhẹ 118gsm, xẻ gấu hai bên cho bước sải chân rộng.",
      "Túi khóa kéo sau lưng đựng vừa chìa khóa và thẻ gửi xe.",
    ],
    description:
      "Quần short chạy bộ 5 inch khô nhanh, bề mặt trơn mát không bết dính khi đổ mồ hôi nhiều.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "athletic",
    occasion: ["the-thao"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["nhanh-kho", "co-gian-4-chieu", "thoang-khi", "truot-nuoc"],
    pattern: "tron",
    badges: ["outlet"],
    isCombo: false,
    bundleIds: ["prod-at-dryfit", "prod-tat-cothap"],
    returnEligible: false,
    returnExclusionReason: "Sản phẩm thuộc đợt giá Outlet xả kho mùa trước, không áp dụng đổi trả.",
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 3,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 68,
        measurements: "Eo 78 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần chạy bộ 5 inch có quần lót lưới bên trong không?",
        answer:
          "Mẫu này là quần 1 lớp không lót để người chạy chủ động kết hợp cùng quần lót thể thao yêu thích.",
      },
    ],
    wishlistCount: 164,
    salesRank: 12,
    createdAt: "2026-08-05T08:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["chay-bo-tap-luyen", "san-outlet"],
  },

  // 11. Quần short linen xám đá
  {
    id: "prod-short-linen",
    slug: "quan-short-linen-pha-cotton-xam-da",
    name: "Quần Short Linen pha Cotton Xám đá",
    shortName: "Quần Short Linen Xám đá",
    categorySlug: "quan-short",
    categoryName: "Quần short",
    shopId: "shop-da-nang",
    gender: "unisex",
    price: 279000,
    image: "/products/quan-short-linen-xam-da.png",
    onModelImage: "/models/model-short-linen-xam.jpg",
    gallery: [
      "/products/quan-short-linen-xam-da.png",
      "/models/model-short-linen-xam.jpg",
      "/products/quan-short-daily-be.png",
      "/atmosphere/cotton-boll-harvest.jpg",
    ],
    colors: [
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#949fa6",
        image: "/products/quan-short-linen-xam-da.png",
      },
      { code: "be", name: "Be cát", hex: "#d6cec1", image: "/products/quan-short-daily-be.png" },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-SL11",
      [
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#949fa6",
          image: "/products/quan-short-linen-xam-da.png",
        },
        { code: "be", name: "Be cát", hex: "#d6cec1", image: "/products/quan-short-daily-be.png" },
      ],
      ALL_SIZES,
      279000,
      {
        xamda: { S: 10, M: 18, L: 16, XL: 9, "2XL": 2 },
        be: { S: 7, M: 14, L: 12, XL: 6, "2XL": 3 },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton",
    gsm: 195,
    fit: "Relaxed fit ống thoáng",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh và giũ phẳng ngay khi lấy khỏi máy giặt.",
      "Là hơi nước khi vải còn hơi ẩm để sợi lanh mềm đẹp.",
    ],
    highlights: [
      "Vân sợi lanh tự nhiên thoáng gió, pha 45% cotton giúp giảm nhăn rõ rệt.",
      "Phom rộng vừa phải phù hợp cả nam và nữ mặc dạo phố hoặc du lịch.",
    ],
    description:
      "Quần short lanh pha bông của Sợi Tự Nhiên Đà Nẵng mang lại cảm giác mát nhẹ ngay cả những ngày nắng trên 35 độ.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "mac-nha"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-polo-kem", "prod-polo-xanhda"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Eo 64 · Mông 91 cm",
        wearingSize: "S",
        note: "Cạp dây rút chỉnh gọn eo dễ mặc",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần linen pha cotton có bị nhăn nhiều như linen 100% không?",
        answer: "Tỷ lệ 45% cotton giúp sợi mềm nhanh và hạn chế gãy nếp mạnh khi ngồi lâu.",
      },
    ],
    wishlistCount: 175,
    salesRank: 13,
    createdAt: "2026-11-04T08:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["soi-xanh-nexus", "cong-so-gon-gang"],
  },

  // 12. Quần jogger terry xám
  {
    id: "prod-jogger-terry",
    slug: "quan-jogger-ni-chan-cua-xam-muoi-tieu",
    name: "Quần Jogger Nỉ chân cua 320gsm Xám tiêu",
    shortName: "Quần Jogger Terry Xám",
    categorySlug: "quan-jogger",
    categoryName: "Quần jogger",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 349000,
    originalPrice: 399000,
    image: "/products/quan-jogger-terry-xam.png",
    onModelImage: "/models/model-jogger-terry-xam.jpg",
    gallery: [
      "/products/quan-jogger-terry-xam.png",
      "/models/model-jogger-terry-xam.jpg",
      "/products/quan-jogger-tech-den.png",
      "/atmosphere/cotton-jersey-drape.webp",
    ],
    colors: [
      {
        code: "xam",
        name: "Xám muối tiêu",
        hex: "#a2acb3",
        image: "/products/quan-jogger-terry-xam.png",
      },
      {
        code: "den",
        name: "Than đen",
        hex: "#273036",
        image: "/products/quan-jogger-tech-den.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JT12",
      [
        {
          code: "xam",
          name: "Xám muối tiêu",
          hex: "#a2acb3",
          image: "/products/quan-jogger-terry-xam.png",
        },
        {
          code: "den",
          name: "Than đen",
          hex: "#273036",
          image: "/products/quan-jogger-tech-den.png",
        },
      ],
      ALL_SIZES,
      349000,
      {
        xam: { S: 11, M: 22, L: 25, XL: 13, "2XL": 5 },
        den: { S: 8, M: 16, L: 19, XL: 10, "2XL": 4 },
      }
    ),
    fabric: "82% Cotton French Terry, 18% Polyester giữ form",
    gsm: 320,
    fit: "Tapered fit thu gọn cổ chân",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy để giữ mặt vải mịn, không xù lông.",
      "Phơi kẹp ngang cạp quần ở nơi thoáng gió.",
    ],
    highlights: [
      "Mặt trong dệt vòng chân cua thoáng khí, không gây bí như nỉ cào bông.",
      "Bo cổ chân bản 5 cm ôm gọn cổ giày mà không bó chặt.",
    ],
    description:
      "Quần jogger nỉ chân cua dày 320gsm giữ phom gối không bị phồng sau thời gian dài sử dụng.",
    sizeChart: JOGGER_SIZE_CHART,
    isFlashSale: true,
    material: "french-terry",
    materialLabel: MATERIAL_LABELS["french-terry"],
    fitType: "regular",
    occasion: ["hang-ngay", "the-thao", "du-lich", "mac-nha"],
    sport: ["di-bo", "gym"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-tat-cotrung", "prod-polo-detkim"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 53,
        measurements: "Eo 65 · Mông 92 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: true,
    videoUrl: "/atmosphere/jacquard-loom-loop.webm",
    videoPoster: "/atmosphere/jacquard-loom-poster.jpg",
    faqs: [
      {
        question: "Quần nỉ chân cua 320gsm có bị đổ lông mặt trong không?",
        answer: "Vải dệt vòng French Terry không cào bông nên không rụng lông vào tất hay đồ lót.",
      },
    ],
    wishlistCount: 231,
    salesRank: 6,
    createdAt: "2026-10-15T08:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["co-ban-hang-ngay", "chay-bo-tap-luyen"],
  },

  // 13. Quần jogger tech đen
  {
    id: "prod-jogger-tech",
    slug: "quan-jogger-co-gian-tech-den-than",
    name: "Quần Jogger Co giãn Tech Đen than",
    shortName: "Quần Jogger Tech Đen",
    categorySlug: "quan-jogger",
    categoryName: "Quần jogger",
    shopId: "shop-ha-noi",
    gender: "nam",
    price: 389000,
    image: "/products/quan-jogger-tech-den.png",
    onModelImage: "/models/model-jogger-tech-den.jpg",
    gallery: [
      "/products/quan-jogger-tech-den.png",
      "/models/model-jogger-tech-den.jpg",
      "/products/quan-jogger-terry-xam.png",
    ],
    colors: [
      {
        code: "den",
        name: "Đen than",
        hex: "#273036",
        image: "/products/quan-jogger-tech-den.png",
      },
      {
        code: "xam",
        name: "Xám muối tiêu",
        hex: "#a2acb3",
        image: "/products/quan-jogger-terry-xam.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JK13",
      [
        {
          code: "den",
          name: "Đen than",
          hex: "#273036",
          image: "/products/quan-jogger-tech-den.png",
        },
        {
          code: "xam",
          name: "Xám muối tiêu",
          hex: "#a2acb3",
          image: "/products/quan-jogger-terry-xam.png",
        },
      ],
      ALL_SIZES,
      389000,
      {
        den: { S: 9, M: 19, L: 21, XL: 12, "2XL": 4 },
        xam: { S: 6, M: 12, L: 11, XL: 7, "2XL": 0 },
      }
    ),
    fabric: "86% Nylon dệt thoi trượt nước nhẹ, 14% Spandex",
    gsm: 185,
    fit: "Slim tapered gọn gàng",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nước lạnh, kéo kín khóa túi trước khi giặt.",
      "Không dùng chất tẩy và không sấy nhiệt cao.",
    ],
    highlights: [
      "Co giãn 4 chiều thoải mái khi di chuyển, lái xe hoặc đi công tác.",
      "Hai túi khóa kéo chìm giữ vật dụng an toàn, bề mặt hạn chế bám bụi.",
    ],
    description:
      "Quần jogger chất liệu kỹ thuật bề mặt lì sang trọng, có thể mặc đi làm môi trường sáng tạo hoặc di chuyển đường dài.",
    sizeChart: JOGGER_SIZE_CHART,
    material: "nylon-tech",
    materialLabel: MATERIAL_LABELS["nylon-tech"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich", "the-thao"],
    sport: ["di-bo", "dap-xe"],
    fabricFeatures: ["co-gian-4-chieu", "truot-nuoc", "it-nhan", "nhanh-kho"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-polo-detkim", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 73,
        measurements: "Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Vải Nylon Tech khi đi lại có phát ra tiếng sột soạt không?",
        answer:
          "Bề mặt được xử lý mờ và pha 14% spandex nên chuyển động êm, không sột soạt như vải gió cứng.",
      },
    ],
    wishlistCount: 169,
    salesRank: 14,
    createdAt: "2026-10-22T08:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["cong-so-gon-gang", "chay-bo-tap-luyen"],
  },

  // 14. Đồ lót boxer modal combo 3 (Combo chọn cỡ từng món)
  {
    id: "prod-dolot-boxer",
    slug: "combo-3-quan-lot-boxer-modal",
    name: "Combo 3 Quần lót Boxer Sợi Modal",
    shortName: "Combo 3 Boxer Modal",
    categorySlug: "do-lot",
    categoryName: "Đồ lót",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 229000,
    originalPrice: 269000,
    image: "/products/do-lot-boxer-modal-3.png",
    onModelImage: "/models/model-mac-nha-modal.jpg",
    gallery: [
      "/products/do-lot-boxer-modal-3.png",
      "/models/model-mac-nha-modal.jpg",
      "/atmosphere/cotton-jersey-drape.webp",
    ],
    colors: [
      {
        code: "combo-trungtinh",
        name: "Combo Xám / Than / Đen",
        hex: "#4a565e",
        image: "/products/do-lot-boxer-modal-3.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-DL14",
      [
        {
          code: "combo-trungtinh",
          name: "Combo Xám / Than / Đen",
          hex: "#4a565e",
          image: "/products/do-lot-boxer-modal-3.png",
        },
      ],
      ALL_SIZES,
      229000,
      {
        "combo-trungtinh": { S: 14, M: 32, L: 35, XL: 24, "2XL": 11 },
      }
    ),
    fabric: "93% Sợi gỗ sồi Modal, 7% Spandex",
    gsm: 180,
    fit: "Boxer brief ôm nâng đỡ không cuộn ống",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới với nước mát dưới 30 độ C.",
      "Nên thay mới đồ lót định kỳ sau 6 tháng sử dụng.",
    ],
    highlights: [
      "Cạp chun dệt mịn không in chữ, không gây hằn đỏ quanh bụng.",
      "Công nghệ may phẳng Flatlock hạn chế cộm đường chỉ vùng đùi.",
    ],
    description:
      "Bộ 3 chiếc quần lót boxer làm từ sợi gỗ sồi modal siêu mềm mát, hút ẩm tốt hơn 50% so với cotton thông thường.",
    sizeChart: UNDERWEAR_SIZE_CHART,
    isFlashSale: true,
    material: "modal",
    materialLabel: MATERIAL_LABELS.modal,
    fitType: "slim",
    occasion: ["hang-ngay", "the-thao", "mac-nha"],
    sport: ["chay-bo", "gym"],
    fabricFeatures: ["tham-hut", "thoang-khi", "khang-mui", "co-gian-4-chieu"],
    pattern: "phoi-mau",
    badges: ["ban-chay"],
    isCombo: true,
    bundleIds: ["prod-at-trang", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Hộp 3 quần lót boxer sợi Modal gồm những màu nào và chọn cỡ ra sao?",
        answer:
          "Mỗi hộp gồm 3 màu trung tính (Xám nhạt, Xám chì, Đen than) đồng nhất theo kích cỡ bạn đã chọn trên trang sản phẩm.",
      },
    ],
    wishlistCount: 268,
    salesRank: 8,
    createdAt: "2026-09-15T08:00:00+07:00",
    shopSizeChart: "underwear",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 15. Đồ lót brief sợi tre combo 3 (Pack niêm phong không đổi trả + Combo chọn cỡ)
  {
    id: "prod-dolot-brief",
    slug: "combo-3-quan-lot-brief-soi-tre",
    name: "Combo 3 Quần lót Brief Sợi tre",
    shortName: "Combo 3 Brief Sợi tre",
    categorySlug: "do-lot",
    categoryName: "Đồ lót",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 209000,
    image: "/products/do-lot-brief-tre-3.png",
    onModelImage: "/models/model-mac-nha-bamboo.jpg",
    gallery: [
      "/products/do-lot-brief-tre-3.png",
      "/models/model-mac-nha-bamboo.jpg",
      "/atmosphere/cotton-boll-harvest.jpg",
    ],
    colors: [
      {
        code: "combo-xanhxam",
        name: "Combo Xanh đá / Xám / Đậm",
        hex: "#546f7d",
        image: "/products/do-lot-brief-tre-3.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-DL15",
      [
        {
          code: "combo-xanhxam",
          name: "Combo Xanh đá / Xám / Đậm",
          hex: "#546f7d",
          image: "/products/do-lot-brief-tre-3.png",
        },
      ],
      ALL_SIZES,
      209000,
      {
        "combo-xanhxam": { S: 12, M: 26, L: 29, XL: 18, "2XL": 9 },
      }
    ),
    fabric: "95% Sợi tre tự nhiên (Bamboo), 5% Spandex",
    gsm: 175,
    fit: "Classic brief thoáng đùi",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt máy nhẹ trong túi giặt, phơi nơi thoáng gió.",
      "Tránh ngâm chất tẩy mạnh để bảo toàn độ mềm sợi tre.",
    ],
    highlights: [
      "Sợi tre tự nhiên hạn chế mùi khó chịu suốt ngày dài.",
      "Nhãn ép nhiệt trong lưng quần, không có tem vải gây ngứa.",
    ],
    description:
      "Bộ 3 quần lót tam giác sợi tre thoáng nhẹ, dành cho người ưu tiên sự gọn gàng khi mặc quần tây hoặc quần short thể thao.",
    sizeChart: UNDERWEAR_SIZE_CHART,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS.bamboo,
    fitType: "slim",
    occasion: ["hang-ngay", "cong-so", "the-thao"],
    sport: ["chay-bo", "di-bo"],
    fabricFeatures: ["khang-mui", "thoang-khi", "tham-hut"],
    pattern: "phoi-mau",
    badges: [],
    isCombo: true,
    bundleIds: ["prod-polo-kem", "prod-short-linen"],
    returnEligible: false,
    returnExclusionReason:
      "Pack đồ lót niêm phong đã mở túi không áp dụng đổi trả để đảm bảo vệ sinh cá nhân.",
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 174,
        weightKg: 68,
        measurements: "Eo 79 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Tại sao pack đồ lót niêm phong không áp dụng đổi trả sau khi bóc?",
        answer:
          "Để bảo đảm tiêu chuẩn vệ sinh cho mọi khách hàng, pack đồ lót niêm phong chỉ hỗ trợ đổi nếu lỗi từ nhà sản xuất khi nhận hàng.",
      },
    ],
    wishlistCount: 129,
    salesRank: 16,
    createdAt: "2026-09-25T08:00:00+07:00",
    shopSizeChart: "underwear",
    collectionSlugs: ["soi-xanh-nexus"],
  },

  // 16. Tất cotton cổ trung combo 5
  {
    id: "prod-tat-cotrung",
    slug: "combo-5-doi-tat-cotton-gan-co-trung",
    name: "Combo 5 đôi Tất Cotton gân cổ trung",
    shortName: "Combo 5 Tất cổ trung",
    categorySlug: "tat-phu-kien",
    categoryName: "Tất & phụ kiện",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 129000,
    originalPrice: 159000,
    image: "/products/tat-cotton-co-trung-5.png",
    onModelImage: "/models/model-tat-co-trung.jpg",
    gallery: [
      "/products/tat-cotton-co-trung-5.png",
      "/models/model-tat-co-trung.jpg",
      "/atmosphere/cotton-jersey-weave.webp",
    ],
    colors: [
      {
        code: "combo-5mau",
        name: "5 tông Trắng đến Đen",
        hex: "#6f7b82",
        image: "/products/tat-cotton-co-trung-5.png",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT16",
      [
        {
          code: "combo-5mau",
          name: "5 tông Trắng đến Đen",
          hex: "#6f7b82",
          image: "/products/tat-cotton-co-trung-5.png",
        },
      ],
      ["M", "L"],
      129000,
      {
        "combo-5mau": { M: 42, L: 38 },
      }
    ),
    fabric: "80% Cotton chải kỹ, 17% Polyamide, 3% Elastane",
    gsm: 210,
    fit: "Cổ trung 16 cm dệt gân giữ cổ",
    origin: "Hà Nội, Việt Nam",
    careGuide: ["Giặt nước mát dưới 40 độ C, lộn mặt trái để hạn chế bám xơ vải."],
    highlights: [
      "Mũi tất nối liền không đường gờ gây cấn ngón chân khi đi giày da hoặc sneaker.",
      "Đệm gót dệt dày hơn 20% tăng độ bền tại vị trí chịu ma sát.",
    ],
    description:
      "Bộ 5 đôi tất cổ trung trải dài dải màu trung tính từ trắng, xám nhạt đến đen, đủ dùng trọn tuần làm việc.",
    sizeChart: SOCK_SIZE_CHART,
    isFlashSale: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "khang-mui", "giu-form"],
    pattern: "gan",
    badges: ["ban-chay"],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-tat-cothap", "prod-jogger-terry"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Cỡ giày 42",
        wearingSize: "L",
      },
      {
        gender: "nu",
        heightCm: 162,
        weightKg: 51,
        measurements: "Cỡ giày 38",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Chính sách bù lẻ chiếc tất thất lạc áp dụng như thế nào?",
        answer:
          "Trong 7 ngày từ khi nhận đơn, nếu thất lạc 1 chiếc tất trong combo, bạn có thể gửi mã đơn tại Trợ giúp để Dệt Kim Hà Nội gửi kèm 1 chiếc đồng màu ở đơn kế tiếp.",
      },
    ],
    wishlistCount: 289,
    salesRank: 15,
    createdAt: "2026-09-10T08:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["co-ban-hang-ngay", "cong-so-gon-gang"],
  },

  // 17. Tất thể thao cổ thấp combo 4
  {
    id: "prod-tat-cothap",
    slug: "combo-4-doi-tat-the-thao-co-thap",
    name: "Combo 4 đôi Tất Thể thao cổ thấp",
    shortName: "Combo 4 Tất cổ thấp",
    categorySlug: "tat-phu-kien",
    categoryName: "Tất & phụ kiện",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 109000,
    image: "/products/tat-the-thao-co-thap-4.png",
    onModelImage: "/models/model-tat-the-thao.jpg",
    gallery: ["/products/tat-the-thao-co-thap-4.png", "/models/model-tat-the-thao.jpg"],
    colors: [
      {
        code: "combo-trangxam",
        name: "Trắng & Xám sáng",
        hex: "#d9e0e4",
        image: "/products/tat-the-thao-co-thap-4.png",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT17",
      [
        {
          code: "combo-trangxam",
          name: "Trắng & Xám sáng",
          hex: "#d9e0e4",
          image: "/products/tat-the-thao-co-thap-4.png",
        },
      ],
      ["M", "L"],
      109000,
      {
        "combo-trangxam": { M: 36, L: 29 },
      }
    ),
    fabric: "75% Cotton thấm hút, 20% Polyester thoát ẩm, 5% Elastane",
    gsm: 190,
    fit: "Cổ thấp ngang mắt cá, có gờ bảo vệ gót",
    origin: "Hà Nội, Việt Nam",
    careGuide: ["Giặt máy nước mát, phơi nơi thoáng gió."],
    highlights: [
      "Lưới thoáng khí mu bàn chân giảm hầm bí khi chạy bộ.",
      "Gờ đệm sau cổ chân ngăn trượt tất vào trong giày thể thao.",
    ],
    description:
      "Bộ 4 đôi tất cổ thấp thiết kế riêng cho giày chạy bộ và sneaker hằng ngày, có đai nén nhẹ giữa lòng bàn chân.",
    sizeChart: SOCK_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "athletic",
    occasion: ["the-thao", "hang-ngay"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["thoang-khi", "tham-hut", "nhanh-kho"],
    pattern: "det-lo",
    badges: [],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-tat-cotrung", "prod-short-run"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 174,
        weightKg: 68,
        measurements: "Cỡ giày 42",
        wearingSize: "L",
      },
      {
        gender: "nu",
        heightCm: 161,
        weightKg: 50,
        measurements: "Cỡ giày 38",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Tất cổ thấp khi chạy bộ đường dài có bị tụt gót không?",
        answer:
          "Thiết kế gờ đệm sau gót kết hợp đai nén giữa bàn chân giữ tất ôm sát, hạn chế tụt vào trong giày.",
      },
    ],
    wishlistCount: 151,
    salesRank: 17,
    createdAt: "2026-10-05T08:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 18. Áo khoác gió xám tro
  {
    id: "prod-aokhoac-gio",
    slug: "ao-khoac-gio-nhe-gap-gon-xam-tro",
    name: "Áo khoác Gió nhẹ gấp gọn Xám tro",
    shortName: "Áo khoác Gió Xám tro",
    categorySlug: "ao-khoac",
    categoryName: "Áo khoác",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 429000,
    originalPrice: 499000,
    image: "/products/ao-khoac-gio-xam-tro.png",
    onModelImage: "/models/model-ao-khoac-gio.jpg",
    gallery: [
      "/products/ao-khoac-gio-xam-tro.png",
      "/models/model-ao-khoac-gio.jpg",
      "/atmosphere/cotton-twill-slate.jpg",
    ],
    colors: [
      {
        code: "xamtro",
        name: "Xám tro",
        hex: "#8e99a0",
        image: "/products/ao-khoac-gio-xam-tro.png",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK18",
      [
        {
          code: "xamtro",
          name: "Xám tro",
          hex: "#8e99a0",
          image: "/products/ao-khoac-gio-xam-tro.png",
        },
      ],
      ALL_SIZES,
      429000,
      {
        xamtro: { S: 8, M: 17, L: 19, XL: 11, "2XL": 0 },
      }
    ),
    fabric: "100% Nylon Ripstop mờ trượt nước nhẹ (PFC-free)",
    gsm: 95,
    fit: "Relaxed layering mặc ngoài áo thun",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Kéo khóa kín trước khi giặt nước lạnh chế độ nhẹ.",
      "Không dùng chất làm mềm để duy trì lớp trượt nước bề mặt.",
    ],
    highlights: [
      "Chắn gió và chống nắng nhẹ, có thể gấp gọn vào chính túi áo mang theo balo.",
      "Hai túi sườn khóa kéo giấu kín và túi trong đựng ví, điện thoại.",
    ],
    description:
      "Áo khoác gió siêu nhẹ chỉ khoảng 210 gram toàn áo, lớp vải lì không sột soạt mạnh, dùng linh hoạt cả mùa nắng lẫn mưa nhẹ.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "relaxed",
    occasion: ["du-lich", "the-thao", "hang-ngay"],
    sport: ["chay-bo", "dap-xe", "di-bo"],
    fabricFeatures: ["truot-nuoc", "nhanh-kho", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["moi", "pre-order"],
    isCombo: false,
    bundleIds: ["prod-at-dryfit", "prod-short-daily"],
    returnEligible: true,
    slaText: "Pre-order giao 3-5 ngày · Kho TP.HCM",
    maxPerOrder: 2,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 73,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
        note: "Khoác ngoài áo thun 220gsm thoải mái",
      },
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 52,
        measurements: "Ngực 82 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
        note: "Dáng rộng nhẹ dễ che nắng khi chạy xe",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: true,
    videoUrl: "/atmosphere/jacquard-loom-loop.webm",
    videoPoster: "/atmosphere/jacquard-loom-poster.jpg",
    faqs: [
      {
        question: "Áo khoác gió trượt nước có đi mưa lớn được không?",
        answer:
          "Lớp phủ PFC-free trượt nước mưa phùn và mưa rào nhẹ 10-15 phút, ưu tiên độ thoáng khí nên không thay thế áo mưa chuyên dụng khi mưa to kéo dài.",
      },
    ],
    wishlistCount: 241,
    salesRank: 18,
    createdAt: "2026-11-18T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 19. Áo thun Cotton Compact 220gsm Cổ tròn Đen tuyền
  {
    id: "prod-bd-at-dentuyen",
    slug: "ao-thun-cotton-compact-220gsm-co-tron-den-tuyen",
    name: "Áo thun Cotton Compact 220gsm Cổ tròn Đen tuyền",
    shortName: "Áo thun Cotton Đen tuyền",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 189000,
    originalPrice: 229000,
    image: "img:apparel/bd-cotton-den-1",
    gallery: [
      "img:apparel/bd-cotton-den-1",
      "img:apparel/bd-cotton-den-2",
      "img:apparel/bd-cotton-den-3",
    ],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1e2226",
        image: "img:apparel/bd-cotton-den-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT19",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1e2226",
          image: "img:apparel/bd-cotton-den-1",
        },
      ],
      ALL_SIZES,
      189000,
      {
        den: {
          S: 22,
          M: 48,
          L: 54,
          XL: 29,
          "2XL": 7,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit gọn vai",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, lộn mặt trái trước khi giặt để bền sắc đen.",
      "Không dùng nước tẩy chứa clo và tránh phơi trực tiếp dưới nắng trưa gắt.",
    ],
    highlights: [
      "Nhuộm hoạt tính hai lần giữ sắc đen tuyền sâu, hạn chế bạc màu sau nhiều lần giặt.",
      "Bo cổ bản 2,2 cm pha 5% spandex kèm dây xương cá sau gáy chống bai giãn.",
    ],
    description:
      "Áo thun cổ tròn màu đen tuyền do Xưởng Dệt Bạch Đằng dệt kim tròn từ sợi bông chải kỹ Compact định lượng 220gsm. Thành phần gồm 95% cotton chải kỹ và 5% spandex cho bề mặt vải mịn, ít xù lông, thấm hút mồ hôi tốt và đứng dáng suốt ngày dài. Cổ áo bo bản 2,2 cm kết hợp đường may vai gia cố dây xương cá giúp giữ vòng cổ ổn định qua hơn 40 chu kỳ giặt máy. Phom dáng vừa vặn gọn vai dễ mặc đi làm thường nhật, dạo phố hoặc làm lớp mặc trong áo sơ mi và áo khoác nhẹ. Nên giặt nước mát dưới 30 độ C, lộn trái khi phơi nơi râm mát và tránh sấy nhiệt trên 60 độ C. Sản phẩm hỗ trợ đổi trả miễn phí trong 7 ngày cùng dịch vụ đổi kích cỡ hai chiều tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo đen tuyền có bị phai màu sang đồ sáng khi giặt chung không?",
        answer:
          "Vải được nhuộm hoạt tính và cố định màu tại xưởng; khuyến nghị giặt riêng ở lần đầu và lộn trái khi giặt máy.",
      },
    ],
    wishlistCount: 286,
    salesRank: 19,
    createdAt: "2026-11-19T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 20. Áo thun Cotton Compact 220gsm Cổ tim Trắng và Xám đá
  {
    id: "prod-bd-at-cotim",
    slug: "ao-thun-cotton-compact-220gsm-co-tim-trang-xam-da",
    name: "Áo thun Cotton Compact 220gsm Cổ tim Trắng và Xám đá",
    shortName: "Áo thun Cổ tim Trắng Xám",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 199000,
    image: "img:apparel/bd-cotim-trang",
    gallery: ["img:apparel/bd-cotim-trang", "img:apparel/bd-cotim-xamda"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f6f7",
        image: "img:apparel/bd-cotim-trang",
      },
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#8d969d",
        image: "img:apparel/bd-cotim-xamda",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT20",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f6f7",
          image: "img:apparel/bd-cotim-trang",
        },
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#8d969d",
          image: "img:apparel/bd-cotim-xamda",
        },
      ],
      ALL_SIZES,
      199000,
      {
        trang: {
          S: 16,
          M: 35,
          L: 31,
          XL: 18,
          "2XL": 3,
        },
        xamda: {
          S: 12,
          M: 28,
          L: 25,
          XL: 14,
          "2XL": 0,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit cổ tim nông gọn cổ",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, phân loại đồ trắng và đồ màu trung tính.",
      "Phơi trên móc vai tròn và là hơi mức dưới 150 độ C ở mặt trái.",
    ],
    highlights: [
      "Độ khoét cổ tim nông vừa phải tạo cảm giác thoáng cổ và thanh thoát phần vai.",
      "Định lượng 220gsm dệt khít giúp bản màu trắng kín đáo, không mỏng lộ.",
    ],
    description:
      "Áo thun cổ tim nam được Xưởng Dệt Bạch Đằng thiết kế với độ khoét chữ V nông 11 cm, giúp phần cổ thoáng nhẹ mà vẫn lịch sự khi mặc độc lập hoặc mặc lót trong áo sơ mi mở cúc. Vải dệt kim tròn từ 95% cotton chải kỹ Compact pha 5% spandex ở định lượng 220gsm cho độ mềm mịn cao, thấm hút mồ hôi tốt và đứng dáng suốt cả ngày. Đường viền cổ tim bo bản 1,8 cm được cắt rập cân đối giúp giữ góc nhọn phẳng, không bị vểnh mép sau nhiều chu kỳ giặt. Phom áo ôm gọn bờ vai, chiều dài thân 67 đến 75 cm theo kích cỡ từ S đến 2XL phù hợp cả sơ vin lẫn thả ngoài. Giặt máy nước mát dưới 30 độ C, không tẩy clo và phơi nơi thoáng gió. Hỗ trợ đổi trả miễn phí trong 7 ngày tại nhà.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 69,
        measurements: "Ngực 95 · Eo 79 · Mông 94 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Cổ tim có bị khoét sâu quá không?",
        answer:
          "Độ sâu cổ tim đạt 11 cm tính từ chân cổ, vừa thoáng cổ khi trời nóng vừa kín đáo khi mặc đi làm.",
      },
    ],
    wishlistCount: 198,
    salesRank: 20,
    createdAt: "2026-11-20T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 21. Áo thun Cotton Compact 220gsm Cổ tim Đen tuyền và Trắng ngà
  {
    id: "prod-bd-at-cotim-den",
    slug: "ao-thun-cotton-compact-220gsm-co-tim-den-tuyen-trang",
    name: "Áo thun Cotton Compact 220gsm Cổ tim Đen tuyền và Trắng ngà",
    shortName: "Áo thun Cổ tim Đen Trắng",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 199000,
    originalPrice: 239000,
    image: "img:apparel/bd-cotim-den",
    gallery: ["img:apparel/bd-cotim-den", "img:apparel/bd-cotim-trang-ngoai"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#202428",
        image: "img:apparel/bd-cotim-den",
      },
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#f2f3f0",
        image: "img:apparel/bd-cotim-trang-ngoai",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT21",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#202428",
          image: "img:apparel/bd-cotim-den",
        },
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#f2f3f0",
          image: "img:apparel/bd-cotim-trang-ngoai",
        },
      ],
      ALL_SIZES,
      199000,
      {
        den: {
          S: 18,
          M: 32,
          L: 29,
          XL: 15,
          "2XL": 7,
        },
        trangnga: {
          S: 11,
          M: 24,
          L: 22,
          XL: 12,
          "2XL": 0,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit ôm gọn ngực và vai",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt nước mát dưới 30 độ C, tách riêng màu đen và màu trắng ngà ở hai lần giặt đầu.",
      "Phơi mặt trái nơi râm thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Đường cắt rập tôn bờ vai gọn gàng, phù hợp phối quần kaki, quần jean hoặc blazer mỏng.",
      "Bề mặt xử lý enzyme giảm xơ bông, chạm mát và dịu da khi mặc trực tiếp.",
    ],
    description:
      "Phiên bản áo thun cổ tim hai tông kinh điển đen tuyền và trắng ngà từ Xưởng Dệt Bạch Đằng, hoàn thiện trên nền vải cotton chải kỹ 220gsm. Cấu trúc 95% sợi bông Compact se đều kết hợp 5% spandex mang lại độ co giãn nhẹ hai chiều, giúp cử động vai và khuỷu tay thoải mái mà vẫn giữ phom gọn gàng. Đường may hai kim ở gấu áo và cửa tay chắc chắn, chịu lực kéo tốt khi giặt máy thường xuyên. Bạn có thể mặc riêng vào ngày nắng nóng hoặc phối bên trong áo khoác nhẹ cho buổi tối se lạnh. Nên lộn trái áo khi giặt dưới 30 độ C, không dùng thuốc tẩy clo và tránh sấy nóng trên 60 độ C. Cửa hàng áp dụng đổi trả miễn phí trong 7 ngày và đổi kích cỡ tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-bd-at-dentuyen", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 74,
        measurements: "Ngực 98 · Eo 82 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo có bị rút chiều dài sau vài lần giặt không?",
        answer:
          "Cây vải mộc đã được xử lý chống co rút trước khi cắt rập, độ co thực tế giữ dưới 2% khi giặt nước mát.",
      },
    ],
    wishlistCount: 164,
    salesRank: 21,
    createdAt: "2026-11-21T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 22. Áo thun Cotton Compact 220gsm Có túi ngực Đen tuyền
  {
    id: "prod-bd-at-tuinguc-den",
    slug: "ao-thun-cotton-compact-220gsm-co-tui-nguc-den-tuyen",
    name: "Áo thun Cotton Compact 220gsm Có túi ngực Đen tuyền",
    shortName: "Áo thun Túi ngực Đen",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 209000,
    image: "img:apparel/bd-tuinguc-den-1",
    gallery: ["img:apparel/bd-tuinguc-den-1", "img:apparel/bd-tuinguc-den-2"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1f2327",
        image: "img:apparel/bd-tuinguc-den-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT22",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1f2327",
          image: "img:apparel/bd-tuinguc-den-1",
        },
      ],
      ALL_SIZES,
      209000,
      {
        den: {
          S: 15,
          M: 31,
          L: 36,
          XL: 20,
          "2XL": 6,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit có túi ngực trái",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy nước mát dưới 30 độ C để giữ phẳng miệng túi ngực.",
      "Không là trực tiếp nhiệt cao lên đường may viền túi.",
    ],
    highlights: [
      "Túi ngực trái kích thước 11 × 12 cm may chặn góc chắc chắn, đựng gọn thẻ xe hoặc kính mát.",
      "Vải cotton 220gsm đứng thân, không bị chảy xệ miệng túi khi đựng vật nhẹ.",
    ],
    description:
      "Áo thun cổ tròn có túi ngực màu đen tuyền của Xưởng Dệt Bạch Đằng là lựa chọn thực dụng cho tủ đồ hằng ngày. Thân áo may từ vải cotton chải kỹ Compact 220gsm gồm 95% cotton và 5% spandex, bề mặt đanh mịn, thấm hút mồ hôi nhanh và giữ đứng dáng phần ngực. Chi tiết túi ngực trái kích thước 11 × 12 cm được may gấp mép đôi và khóa chỉ hai góc trên để hạn chế rách hoặc chảy dáng khi để thẻ nhân viên, vé xe hay bút nhỏ. Phom Regular vừa vặn vai, chiều dài cân đối dễ phối với quần short cotton hoặc quần jean tối màu. Giặt máy vòng quay nhẹ dưới 30 độ C, không tẩy clo và phơi trong bóng râm để bền sắc đen. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng đổi kích cỡ hai chiều.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "giu-form", "thoang-khi"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-at-xamda", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 174,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Túi ngực có bị chảy xệ nếu gài kính mát không?",
        answer:
          "Vải định lượng 220gsm kèm đường may chặn hai góc miệng túi giúp giữ phẳng tốt khi gài kính nhẹ.",
      },
    ],
    wishlistCount: 152,
    salesRank: 22,
    createdAt: "2026-11-22T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 23. Áo thun Cotton Compact 220gsm Cổ tròn Đỏ tươi và Trắng tinh
  {
    id: "prod-bd-at-do-trang",
    slug: "ao-thun-cotton-compact-220gsm-co-tron-do-tuoi-trang",
    name: "Áo thun Cotton Compact 220gsm Cổ tròn Đỏ tươi và Trắng tinh",
    shortName: "Áo thun Cotton Đỏ Trắng",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 189000,
    image: "img:apparel/bd-studio-do",
    gallery: [
      "img:apparel/bd-studio-do",
      "img:apparel/bd-studio-trang",
      "img:apparel/bd-studio-trang-sau",
    ],
    colors: [
      {
        code: "dotuoi",
        name: "Đỏ tươi",
        hex: "#c92a2a",
        image: "img:apparel/bd-studio-do",
      },
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f5f6f7",
        image: "img:apparel/bd-studio-trang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT23",
      [
        {
          code: "dotuoi",
          name: "Đỏ tươi",
          hex: "#c92a2a",
          image: "img:apparel/bd-studio-do",
        },
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f5f6f7",
          image: "img:apparel/bd-studio-trang",
        },
      ],
      ALL_SIZES,
      189000,
      {
        dotuoi: {
          S: 14,
          M: 26,
          L: 28,
          XL: 15,
          "2XL": 7,
        },
        trang: {
          S: 20,
          M: 42,
          L: 38,
          XL: 21,
          "2XL": 7,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit đứng dáng cổ tròn",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt riêng màu đỏ tươi trong hai lần đầu bằng nước lạnh dưới 30 độ C.",
      "Phơi mặt trái nơi thoáng gió, tránh vắt xoắn mạnh làm biến dạng bo cổ.",
    ],
    highlights: [
      "Sắc đỏ tươi nổi bật kết hợp phiên bản trắng tinh dễ phối đồ nhóm hoặc mặc cuối tuần.",
      "Bản màu trắng dệt khít 220gsm kín đáo, không mỏng lộ nội y.",
    ],
    description:
      "Bộ đôi màu sắc nổi bật đỏ tươi và trắng tinh trong dòng áo thun Cotton Compact 220gsm của Xưởng Dệt Bạch Đằng. Sản phẩm sử dụng 95% sợi bông chải kỹ Compact cùng 5% spandex, xử lý chống co rút trước khi cắt rập nên giữ kích thước ổn định qua nhiều lần giặt máy. Cổ áo bo bản 2,2 cm đàn hồi tốt, đường may vai và nách đều mũi giúp mặc êm da suốt ngày dài vận động hoặc di chuyển. Phom dáng Regular tiêu chuẩn gọn gàng cho vóc dáng người Việt, dễ kết hợp cùng quần short kaki, quần jean hoặc quần jogger. Lưu ý giặt riêng bản màu đỏ ở hai lần đầu dưới 30 độ C, không dùng chất tẩy clo và tránh sấy nhiệt trên 60 độ C. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-bd-at-dentuyen", "prod-at-xanhthan"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 73,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu đỏ tươi có dễ lem sang đồ trắng không?",
        answer:
          "Vải nhuộm hoạt tính bền màu nhưng vẫn nên giặt riêng màu đậm trong 1-2 lần đầu với nước mát.",
      },
    ],
    wishlistCount: 141,
    salesRank: 23,
    createdAt: "2026-11-23T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 24. Áo thun Cotton Compact 220gsm Cổ tròn Xám tiêu và Xám sáng
  {
    id: "prod-bd-at-xamtieu",
    slug: "ao-thun-cotton-compact-220gsm-co-tron-xam-tieu-xam-sang",
    name: "Áo thun Cotton Compact 220gsm Cổ tròn Xám tiêu và Xám sáng",
    shortName: "Áo thun Cotton Xám tiêu",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 189000,
    image: "img:apparel/bd-xamtieu-1",
    gallery: ["img:apparel/bd-xamtieu-1", "img:apparel/bd-xamsang-2", "img:apparel/bd-xam-chitiet"],
    colors: [
      {
        code: "xamtieu",
        name: "Xám tiêu",
        hex: "#7f888f",
        image: "img:apparel/bd-xamtieu-1",
      },
      {
        code: "xamsang",
        name: "Xám sáng",
        hex: "#c2c8cc",
        image: "img:apparel/bd-xamsang-2",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT24",
      [
        {
          code: "xamtieu",
          name: "Xám tiêu",
          hex: "#7f888f",
          image: "img:apparel/bd-xamtieu-1",
        },
        {
          code: "xamsang",
          name: "Xám sáng",
          hex: "#c2c8cc",
          image: "img:apparel/bd-xamsang-2",
        },
      ],
      ALL_SIZES,
      189000,
      {
        xamtieu: {
          S: 19,
          M: 34,
          L: 37,
          XL: 16,
          "2XL": 7,
        },
        xamsang: {
          S: 13,
          M: 27,
          L: 24,
          XL: 11,
          "2XL": 0,
        },
      }
    ),
    fabric: "92% Cotton chải kỹ Compact, 5% Polyester melange, 3% Spandex",
    gsm: 220,
    fit: "Regular fit thoáng mát",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, lộn trái để mặt vải melange không xù lông.",
      "Phơi râm thoáng gió và là hơi mức nhiệt trung bình.",
    ],
    highlights: [
      "Sợi xe vân muối tiêu (melange) che nếp nhăn tốt, phù hợp di chuyển cả ngày.",
      "Bo cổ dày 2,2 cm liền màu, giữ dáng cổ gọn sau nhiều chu kỳ giặt.",
    ],
    description:
      "Áo thun cổ tròn sắc xám tiêu và xám sáng từ Xưởng Dệt Bạch Đằng sử dụng kỹ thuật xe sợi melange tạo hiệu ứng vân vải tự nhiên và sạch mắt. Thành phần gồm 92% cotton chải kỹ Compact, 5% sợi melange ổn định sắc độ và 3% spandex ở định lượng 220gsm, vừa thấm hút mồ hôi tốt vừa hạn chế nhăn khi ngồi làm việc hoặc đi đường dài. Đường may vai có băng xương cá chống dão khi treo móc, tay áo cắt vừa bắp tay không bó chặt. Dải màu xám trung tính rất dễ phối cùng quần short be, quần jogger đen hoặc quần tây xanh than. Giặt máy nước mát dưới 30 độ C, tránh thuốc tẩy clo và sấy nhiệt trên 60 độ C. Hỗ trợ đổi trả miễn phí 7 ngày cùng đổi kích cỡ hai chiều.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "it-nhan", "giu-form"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-xanhthan", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Vải xám tiêu có pha polyester có bị nóng không?",
        answer:
          "Tỷ lệ cotton đạt 92% và chỉ 5% sợi melange tạo vân nên áo vẫn thoáng mát và thấm hút mồ hôi tương đương áo cotton 220gsm thuần.",
      },
    ],
    wishlistCount: 211,
    salesRank: 24,
    createdAt: "2026-11-24T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 25. Áo thun Cotton Compact 220gsm Nhuộm đất Be cát và Nâu rêu
  {
    id: "prod-bd-at-becat-naureu",
    slug: "ao-thun-cotton-compact-220gsm-nhuom-dat-be-cat-nau-reu",
    name: "Áo thun Cotton Compact 220gsm Nhuộm đất Be cát và Nâu rêu",
    shortName: "Áo thun Be cát Nâu rêu",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 199000,
    image: "img:apparel/bd-becat-1",
    gallery: ["img:apparel/bd-becat-1", "img:apparel/bd-naureu-2"],
    colors: [
      {
        code: "becat",
        name: "Be cát",
        hex: "#cbb89d",
        image: "img:apparel/bd-becat-1",
      },
      {
        code: "naureu",
        name: "Nâu rêu",
        hex: "#8e8268",
        image: "img:apparel/bd-naureu-2",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT25",
      [
        {
          code: "becat",
          name: "Be cát",
          hex: "#cbb89d",
          image: "img:apparel/bd-becat-1",
        },
        {
          code: "naureu",
          name: "Nâu rêu",
          hex: "#8e8268",
          image: "img:apparel/bd-naureu-2",
        },
      ],
      ALL_SIZES,
      199000,
      {
        becat: {
          S: 15,
          M: 29,
          L: 30,
          XL: 14,
          "2XL": 7,
        },
        naureu: {
          S: 11,
          M: 23,
          L: 26,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit hơi thoáng vai",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy nước mát dưới 30 độ C, không ngâm bột giặt quá 20 phút.",
      "Phơi râm thoáng gió để giữ sắc đất ấm tự nhiên.",
    ],
    highlights: [
      "Bảng màu đất trung tính be cát và nâu rêu dịu mắt, hợp nhiều tông da.",
      "Sợi bông Compact 220gsm chải kỹ giúp bề mặt lì mịn, mặc mát cả ngày.",
    ],
    description:
      "Dòng áo thun tông màu đất gồm be cát và nâu rêu được Xưởng Dệt Bạch Đằng nhuộm hoạt tính theo sắc độ trầm ấm, dễ phối với quần denim, quần kaki hay quần short linen. Nền vải 95% cotton chải kỹ Compact kết hợp 5% spandex định lượng 220gsm cho độ dày chắc tay nhưng vẫn đảm bảo lưu thông khí tốt trong thời tiết nóng ẩm. Kiểu dáng unisex vừa vặn bờ vai, cổ tròn bo 2,2 cm giữ dáng phẳng và không cộm chỉ ở vùng gáy. Chiều dài thân áo từ 67 đến 75 cm thích hợp cho cả nam và nữ mặc đi cà phê, làm việc tại môi trường sáng tạo hoặc đi du lịch cuối tuần. Giặt nhẹ dưới 30 độ C, lộn trái khi phơi và không dùng thuốc tẩy clo. Áp dụng đổi trả miễn phí 7 ngày và đổi kích cỡ hai chiều.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-bd-at-dentuyen"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 68,
        measurements: "Ngực 95 · Eo 79 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Nữ cao 1m60 nặng 50 kg nên chọn kích cỡ nào cho mẫu unisex này?",
        answer:
          "Kích cỡ S có vòng ngực 94 cm và dài áo 67 cm, mặc gọn vai và thoải mái cho nữ cao 1m58-1m65.",
      },
    ],
    wishlistCount: 184,
    salesRank: 25,
    createdAt: "2026-11-25T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 26. Áo thun nữ Cotton Compact 220gsm Dáng gọn Đen tuyền và Trắng
  {
    id: "prod-bd-at-nu-trang-den",
    slug: "ao-thun-nu-cotton-compact-220gsm-dang-gon-den-trang",
    name: "Áo thun nữ Cotton Compact 220gsm Dáng gọn Đen tuyền và Trắng",
    shortName: "Áo thun nữ Dáng gọn Đen Trắng",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 179000,
    originalPrice: 209000,
    image: "img:apparel/bd-nu-den-1",
    gallery: [
      "img:apparel/bd-nu-den-1",
      "img:apparel/bd-nu-trang-2",
      "img:apparel/bd-nu-trang-sau",
    ],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1c2024",
        image: "img:apparel/bd-nu-den-1",
      },
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f6f7f8",
        image: "img:apparel/bd-nu-trang-2",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT26",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1c2024",
          image: "img:apparel/bd-nu-den-1",
        },
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f6f7f8",
          image: "img:apparel/bd-nu-trang-2",
        },
      ],
      ALL_SIZES,
      179000,
      {
        den: {
          S: 28,
          M: 36,
          L: 24,
          XL: 10,
          "2XL": 3,
        },
        trang: {
          S: 25,
          M: 33,
          L: 21,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "94% Cotton chải kỹ Compact, 6% Spandex",
    gsm: 220,
    fit: "Slim fit nữ ôm gọn vai eo",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt trong túi giặt lưới với nước mát dưới 30 độ C để giữ bo cổ mảnh luôn phẳng.",
      "Không dùng nước tẩy clo, phơi ngang thân áo nơi thoáng gió.",
    ],
    highlights: [
      "Rập cắt riêng cho dáng nữ với vòng nách gọn và thân áo ôm nhẹ tôn eo.",
      "Pha 6% spandex co giãn linh hoạt, bản màu trắng 220gsm dày dặn không lộ nội y.",
    ],
    description:
      "Mẫu áo thun nữ dáng gọn của Xưởng Dệt Bạch Đằng được phát triển trên bộ rập riêng cho nữ giới với bờ vai gọn, tay ngắn ôm vừa và độ lượn eo nhẹ nhàng. Chất vải 94% cotton chải kỹ Compact kết hợp 6% spandex định lượng 220gsm đem lại cảm giác mềm mát, thấm hút mồ hôi nhanh và độ đàn hồi ổn định khi vận động. Màu đen tuyền giúp thon gọn vóc dáng trong khi bản màu trắng tinh đủ dày để mặc tự tin dưới nắng mà không lo mỏng lộ. Cổ tròn viền mảnh 1,6 cm may phẳng tạo nét thanh thoát khi phối cùng chân váy, quần ống suông hoặc mặc trong áo blazer công sở. Khuyến nghị cho vào túi giặt lưới, giặt nước dưới 30 độ C và phơi râm. Sản phẩm áp dụng đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "slim",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "co-gian-4-chieu", "giu-form"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-xamda", "prod-bd-at-nu-hong-xam"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dáng nữ ôm gọn có cần tăng một kích cỡ nếu thích mặc thoải mái không?",
        answer:
          "Nếu thích mặc rộng hơn một chút ở vùng bụng và cánh tay, bạn có thể chọn tăng một kích cỡ so với bảng tiêu chuẩn.",
      },
    ],
    wishlistCount: 245,
    salesRank: 26,
    createdAt: "2026-11-26T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 27. Áo thun nữ Cotton Compact 220gsm Hồng phấn và Xám chì
  {
    id: "prod-bd-at-nu-hong-xam",
    slug: "ao-thun-nu-cotton-compact-220gsm-hong-phan-xam-chi",
    name: "Áo thun nữ Cotton Compact 220gsm Hồng phấn và Xám chì",
    shortName: "Áo thun nữ Hồng phấn Xám chì",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 185000,
    image: "img:apparel/bd-nu-hongphan",
    gallery: ["img:apparel/bd-nu-hongphan", "img:apparel/bd-nu-xamchi"],
    colors: [
      {
        code: "hongphan",
        name: "Hồng phấn",
        hex: "#d9a7a0",
        image: "img:apparel/bd-nu-hongphan",
      },
      {
        code: "xamchi",
        name: "Xám chì",
        hex: "#4f5459",
        image: "img:apparel/bd-nu-xamchi",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT27",
      [
        {
          code: "hongphan",
          name: "Hồng phấn",
          hex: "#d9a7a0",
          image: "img:apparel/bd-nu-hongphan",
        },
        {
          code: "xamchi",
          name: "Xám chì",
          hex: "#4f5459",
          image: "img:apparel/bd-nu-xamchi",
        },
      ],
      ALL_SIZES,
      185000,
      {
        hongphan: {
          S: 24,
          M: 31,
          L: 19,
          XL: 8,
          "2XL": 0,
        },
        xamchi: {
          S: 18,
          M: 27,
          L: 20,
          XL: 11,
          "2XL": 0,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit nữ thoải mái",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước mát dưới 30 độ C, tách màu hồng phấn khỏi đồ tối màu.",
      "Phơi râm thoáng gió và là hơi mặt trái ở nhiệt độ dưới 150 độ C.",
    ],
    highlights: [
      "Sắc hồng phấn dịu nhẹ và xám chì thanh lịch dễ mặc hằng ngày hoặc ở nhà.",
      "Xử lý giặt mềm enzyme tại xưởng cho cảm giác mịn mát ngay lần mặc đầu tiên.",
    ],
    description:
      "Áo thun nữ cổ tròn phom vừa vặn gồm hai màu hồng phấn dịu nhẹ và xám chì trung tính, sản xuất trực tiếp tại Xưởng Dệt Bạch Đằng. Nền vải 95% cotton chải kỹ Compact và 5% spandex ở định lượng 220gsm được xử lý giặt mềm enzyme giúp sợi vải êm dịu với làn da nhạy cảm, thấm hút mồ hôi nhanh và hạn chế xù lông sau nhiều lần giặt. Phom dáng Regular nữ có độ suông nhẹ ở eo tạo sự thoáng mát khi đi làm, dạo phố hay mặc thư giãn tại nhà. Đường may gấu áo và cửa tay đều chỉ, giữ mép vải phẳng không xoắn sau khi giặt máy. Nên lộn trái khi giặt dưới 30 độ C, không dùng chất tẩy mạnh và phơi nơi râm mát. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng bưu tá đổi kích cỡ tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "mac-nha", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-bd-at-nu-trang-den", "prod-bd-at-nu-bacha-do"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu hồng phấn có dễ bị xỉn sau nhiều lần giặt không?",
        answer:
          "Sợi bông được nhuộm hoạt tính và không chứa chất huỳnh quang nên giữ sắc hồng dịu ổn định khi giặt nước mát.",
      },
    ],
    wishlistCount: 173,
    salesRank: 27,
    createdAt: "2026-11-27T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 28. Áo thun nữ Cotton Compact 220gsm Xanh bạc hà và Đỏ tươi
  {
    id: "prod-bd-at-nu-bacha-do",
    slug: "ao-thun-nu-cotton-compact-220gsm-xanh-bac-ha-do-tuoi",
    name: "Áo thun nữ Cotton Compact 220gsm Xanh bạc hà và Đỏ tươi",
    shortName: "Áo thun nữ Bạc hà Đỏ",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 185000,
    image: "img:apparel/bd-nu-bacha",
    gallery: ["img:apparel/bd-nu-bacha", "img:apparel/bd-nu-do"],
    colors: [
      {
        code: "bacha",
        name: "Xanh bạc hà",
        hex: "#cde8d5",
        image: "img:apparel/bd-nu-bacha",
      },
      {
        code: "dotuoi",
        name: "Đỏ tươi",
        hex: "#d43535",
        image: "img:apparel/bd-nu-do",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT28",
      [
        {
          code: "bacha",
          name: "Xanh bạc hà",
          hex: "#cde8d5",
          image: "img:apparel/bd-nu-bacha",
        },
        {
          code: "dotuoi",
          name: "Đỏ tươi",
          hex: "#d43535",
          image: "img:apparel/bd-nu-do",
        },
      ],
      ALL_SIZES,
      185000,
      {
        bacha: {
          S: 21,
          M: 29,
          L: 18,
          XL: 9,
          "2XL": 7,
        },
        dotuoi: {
          S: 16,
          M: 24,
          L: 15,
          XL: 7,
          "2XL": 3,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit nữ gọn vai",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, giặt riêng màu đỏ tươi trong hai lần đầu.",
      "Không tẩy clo và tránh sấy nóng trên 60 độ C.",
    ],
    highlights: [
      "Tông xanh bạc hà sáng da cho mùa hè và đỏ tươi nổi bật cho dịp cuối tuần.",
      "Sợi cotton chải kỹ 220gsm thoáng khí, ít nhăn khi gấp gọn trong vali du lịch.",
    ],
    description:
      "Áo thun nữ cổ tròn màu xanh bạc hà và đỏ tươi được Xưởng Dệt Bạch Đằng hoàn thiện trên chất liệu 95% cotton chải kỹ Compact kết hợp 5% spandex ở định lượng 220gsm. Sắc xanh bạc hà pastel mang lại vẻ tươi mát cho ngày nắng, trong khi màu đỏ tươi tạo điểm nhấn rõ nét khi phối cùng quần denim hoặc chân váy sáng màu. Vải dệt kim tròn mật độ cao giúp áo đứng phom, thấm hút mồ hôi nhanh và không lộ lớp mặc trong. Đường may cổ bản 2 cm ôm êm sát chân cổ, vai áo gọn giúp dáng người cân đối khi sơ vin hoặc thả tự nhiên. Khuyến nghị giặt nhẹ dưới 30 độ C, tách riêng màu đỏ ở hai lần giặt đầu và phơi nơi thoáng gió. Sản phẩm hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-bd-at-nu-trang-den", "prod-bd-at-nu-hong-xam"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 162,
        weightKg: 50,
        measurements: "Ngực 81 · Eo 63 · Mông 89 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu xanh bạc hà sáng có bị mỏng không?",
        answer:
          "Định lượng 220gsm dày hơn áo thun thông thường nên giữ độ kín đáo tốt ngay cả ở các tông pastel sáng.",
      },
    ],
    wishlistCount: 138,
    salesRank: 28,
    createdAt: "2026-11-28T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 29. Áo thun nữ Cotton pha Modal 210gsm Nâu đất và Hồng san hô
  {
    id: "prod-bd-at-nu-naudat-hong",
    slug: "ao-thun-nu-cotton-modal-210gsm-nau-dat-hong-san-ho",
    name: "Áo thun nữ Cotton pha Modal 210gsm Nâu đất và Hồng san hô",
    shortName: "Áo thun nữ Modal Nâu Hồng",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 195000,
    image: "img:apparel/bd-nu-naudat",
    gallery: ["img:apparel/bd-nu-naudat", "img:apparel/bd-nu-hongsanho"],
    colors: [
      {
        code: "naudat",
        name: "Nâu đất",
        hex: "#6e6058",
        image: "img:apparel/bd-nu-naudat",
      },
      {
        code: "hongsanho",
        name: "Hồng san hô",
        hex: "#d88c86",
        image: "img:apparel/bd-nu-hongsanho",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT29",
      [
        {
          code: "naudat",
          name: "Nâu đất",
          hex: "#6e6058",
          image: "img:apparel/bd-nu-naudat",
        },
        {
          code: "hongsanho",
          name: "Hồng san hô",
          hex: "#d88c86",
          image: "img:apparel/bd-nu-hongsanho",
        },
      ],
      ALL_SIZES,
      195000,
      {
        naudat: {
          S: 19,
          M: 28,
          L: 22,
          XL: 10,
          "2XL": 3,
        },
        hongsanho: {
          S: 17,
          M: 25,
          L: 18,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "55% Cotton chải kỹ Compact, 40% Sợi gỗ sồi Modal, 5% Spandex",
    gsm: 210,
    fit: "Relaxed fit nữ rủ mềm tự nhiên",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi ngang trên thanh móc để sợi gỗ sồi Modal không bị kéo giãn chiều dài.",
    ],
    highlights: [
      "Pha 40% sợi gỗ sồi Modal tăng khả năng hút ẩm và tạo độ rủ mềm mát trên da.",
      "Hai tông nâu đất và hồng san hô thanh nhã, phù hợp mặc nhà lẫn dạo phố.",
    ],
    description:
      "Áo thun nữ sợi bông pha gỗ sồi Modal của Xưởng Dệt Bạch Đằng kết hợp ưu điểm đứng dáng của cotton chải kỹ cùng sự mát mịn đặc trưng của sợi Modal. Tỷ lệ 55% cotton Compact, 40% sợi gỗ sồi Modal và 5% spandex ở định lượng 210gsm giúp bề mặt vải mềm rủ, ít nhăn nhàu và hút ẩm vượt trội trong thời tiết nóng ẩm. Dáng áo Relaxed thoải mái ở vai và tay áo tạo cảm giác nhẹ nhõm khi mặc đi làm ngày cuối tuần, đi dạo hoặc mặc nghỉ ngơi tại nhà. Đường may phẳng mặt trong hạn chế cọ xát da, tem thông số ép nhiệt sau gáy không gây ngứa. Khuyến nghị giặt trong túi lưới dưới 30 độ C, không vắt xoắn mạnh và phơi ngang nơi râm mát. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "modal",
    materialLabel: MATERIAL_LABELS["modal"],
    fitType: "relaxed",
    occasion: ["hang-ngay", "mac-nha", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "it-nhan", "khang-mui"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dolot-boxer", "prod-bd-at-nu-hong-xam"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 84 · Eo 65 · Mông 91 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Vải pha 40% Modal có dễ bị giãn chảy sau khi giặt máy không?",
        answer:
          "Tỷ lệ 55% cotton và 5% spandex giúp khóa cấu trúc vải ổn định; chỉ cần dùng túi giặt lưới và phơi ngang là áo giữ phom rất lâu.",
      },
    ],
    wishlistCount: 205,
    salesRank: 29,
    createdAt: "2026-11-29T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 30. Áo thun nữ Cotton Compact 220gsm Cổ tròn Đen than và Trắng ngà
  {
    id: "prod-bd-at-nu-den-trang-pho",
    slug: "ao-thun-nu-cotton-compact-220gsm-co-tron-den-than-trang-nga",
    name: "Áo thun nữ Cotton Compact 220gsm Cổ tròn Đen than và Trắng ngà",
    shortName: "Áo thun nữ Đen than Trắng ngà",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 179000,
    image: "img:apparel/bd-nu-pho-den",
    gallery: [
      "img:apparel/bd-nu-pho-den",
      "img:apparel/bd-nu-pho-trang",
      "img:apparel/bd-nu-pho-den-sau",
    ],
    colors: [
      {
        code: "denthan",
        name: "Đen than",
        hex: "#23272c",
        image: "img:apparel/bd-nu-pho-den",
      },
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#f3f4f2",
        image: "img:apparel/bd-nu-pho-trang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT30",
      [
        {
          code: "denthan",
          name: "Đen than",
          hex: "#23272c",
          image: "img:apparel/bd-nu-pho-den",
        },
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#f3f4f2",
          image: "img:apparel/bd-nu-pho-trang",
        },
      ],
      ALL_SIZES,
      179000,
      {
        denthan: {
          S: 22,
          M: 35,
          L: 25,
          XL: 12,
          "2XL": 7,
        },
        trangnga: {
          S: 20,
          M: 30,
          L: 23,
          XL: 11,
          "2XL": 7,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit gọn nhẹ dễ sơ vin",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, tách riêng đồ tối và đồ sáng.",
      "Phơi mặt trái nơi thoáng gió, là hơi nhiệt độ vừa dưới 150 độ C.",
    ],
    highlights: [
      "Chiều dài thân áo vừa ngang hông giúp sơ vin với quần cạp cao không bị cộm vải.",
      "Mặt vải cotton 220gsm xử lý chống xù lông giữ áo luôn mới sau nhiều lần giặt.",
    ],
    description:
      "Áo thun nữ cổ tròn cơ bản hai sắc đen than và trắng ngà từ Xưởng Dệt Bạch Đằng, thiết kế tối giản để phối nhanh với quần tây cạp cao, quần ống rộng hoặc chân váy chữ A. Vải dệt từ 95% cotton chải kỹ Compact và 5% spandex ở định lượng 220gsm cho độ đứng phom tự nhiên, không bám dính mồ hôi vào lưng khi di chuyển ngoài trời. Đường cắt nách và tay áo gọn gàng che khuyết điểm bắp tay, bo cổ tròn dày 2 cm ôm đều quanh chân cổ không xô lệch. Nhờ định lượng dày dặn và độ co rút thấp, sản phẩm giữ kích thước ổn định qua nhiều chu kỳ giặt máy. Giặt nước mát dưới 30 độ C, không tẩy clo và phơi nơi râm thoáng. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng đổi kích cỡ hai chiều.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-bd-at-nu-trang-den", "prod-bd-at-nu-naudat-hong"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 166,
        weightKg: 54,
        measurements: "Ngực 84 · Eo 65 · Mông 92 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo này khác gì mẫu áo thun nữ dáng gọn?",
        answer:
          "Mẫu này có phom Regular thoáng nhẹ phần eo hơn và độ dài thân cân đối để dễ sơ vin với quần cạp cao.",
      },
    ],
    wishlistCount: 162,
    salesRank: 30,
    createdAt: "2026-11-30T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 31. Áo thun Cotton Compact 220gsm Kẻ sọc ngang Trắng đen và Xám
  {
    id: "prod-bd-at-soc-trangden",
    slug: "ao-thun-cotton-compact-220gsm-ke-soc-ngang-trang-den",
    name: "Áo thun Cotton Compact 220gsm Kẻ sọc ngang Trắng đen và Xám",
    shortName: "Áo thun Sọc ngang Trắng đen",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 219000,
    image: "img:apparel/bd-soc-nam-1",
    gallery: ["img:apparel/bd-soc-nam-1", "img:apparel/bd-soc-nam-2", "img:apparel/bd-soc-nam-xam"],
    colors: [
      {
        code: "soctrangden",
        name: "Sọc trắng đen",
        hex: "#2a2f35",
        image: "img:apparel/bd-soc-nam-1",
      },
      {
        code: "socxam",
        name: "Sọc trắng xám",
        hex: "#7e868d",
        image: "img:apparel/bd-soc-nam-xam",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT31",
      [
        {
          code: "soctrangden",
          name: "Sọc trắng đen",
          hex: "#2a2f35",
          image: "img:apparel/bd-soc-nam-1",
        },
        {
          code: "socxam",
          name: "Sọc trắng xám",
          hex: "#7e868d",
          image: "img:apparel/bd-soc-nam-xam",
        },
      ],
      ALL_SIZES,
      219000,
      {
        soctrangden: {
          S: 15,
          M: 29,
          L: 32,
          XL: 18,
          "2XL": 7,
        },
        socxam: {
          S: 10,
          M: 21,
          L: 24,
          XL: 13,
          "2XL": 0,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact dệt sợi nhuộm sẵn, 5% Spandex",
    gsm: 220,
    fit: "Regular fit trẻ trung",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt nước mát dưới 30 độ C, không dùng chất tẩy clo để giữ độ tương phản sắc sọc.",
      "Phơi mặt trái nơi thoáng gió và là hơi mức nhiệt trung bình.",
    ],
    highlights: [
      "Kẻ sọc dệt trực tiếp từ sợi nhuộm sẵn (yarn-dyed), không in mực nên không bong tróc hay lem màu.",
      "Đường sọc hai bên sườn áo được căn khớp tỉ mỉ khi cắt rập.",
    ],
    description:
      "Áo thun kẻ sọc ngang cổ tròn của Xưởng Dệt Bạch Đằng được dệt trực tiếp từ sợi bông nhuộm sẵn trước khi lên khung dệt kim tròn, giúp đường sọc sắc nét cả hai mặt và không bao giờ bong nứt như họa tiết in. Chất vải 95% cotton chải kỹ Compact pha 5% spandex ở định lượng 220gsm thấm hút tốt, thoáng da và đứng dáng gọn gàng. Bản sọc rộng 1,6 cm với hai lựa chọn sọc trắng đen cổ điển và sọc trắng xám dịu mắt dễ phối cùng quần jean xanh, quần short be hoặc quần jogger tối màu. Các đường sọc ở đường ráp sườn được căn đều tay, bo cổ tròn dệt chắc chắn giữ phom bền bỉ. Giặt máy nhẹ dưới 30 độ C, không tẩy clo và phơi trong bóng râm. Áp dụng đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "phoi-mau",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-bd-at-dentuyen"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Sọc đen trên nền trắng có bị lem màu khi giặt không?",
        answer:
          "Sợi đen và sợi trắng đều được cố định màu trước khi dệt nên không lem sang nhau khi giặt bằng nước mát dưới 30 độ C.",
      },
    ],
    wishlistCount: 189,
    salesRank: 31,
    createdAt: "2026-12-01T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 32. Áo thun Cotton Compact 220gsm Kẻ sọc Xanh than và Sọc be
  {
    id: "prod-bd-at-soc-xanhthan",
    slug: "ao-thun-cotton-compact-220gsm-ke-soc-xanh-than-be",
    name: "Áo thun Cotton Compact 220gsm Kẻ sọc Xanh than và Sọc be",
    shortName: "Áo thun Sọc Xanh than Be",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 219000,
    image: "img:apparel/bd-soc-xanhthan-1",
    gallery: [
      "img:apparel/bd-soc-xanhthan-1",
      "img:apparel/bd-soc-be-2",
      "img:apparel/bd-soc-manh-3",
    ],
    colors: [
      {
        code: "socxanhthan",
        name: "Sọc xanh than trắng",
        hex: "#2c3e52",
        image: "img:apparel/bd-soc-xanhthan-1",
      },
      {
        code: "socbe",
        name: "Sọc xanh than be",
        hex: "#8f7c66",
        image: "img:apparel/bd-soc-be-2",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT32",
      [
        {
          code: "socxanhthan",
          name: "Sọc xanh than trắng",
          hex: "#2c3e52",
          image: "img:apparel/bd-soc-xanhthan-1",
        },
        {
          code: "socbe",
          name: "Sọc xanh than be",
          hex: "#8f7c66",
          image: "img:apparel/bd-soc-be-2",
        },
      ],
      ALL_SIZES,
      219000,
      {
        socxanhthan: {
          S: 18,
          M: 30,
          L: 27,
          XL: 15,
          "2XL": 7,
        },
        socbe: {
          S: 16,
          M: 26,
          L: 22,
          XL: 11,
          "2XL": 3,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact dệt sợi nhuộm sẵn, 5% Spandex",
    gsm: 220,
    fit: "Regular fit unisex phong cách hải quân",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi nơi thoáng gió, tránh sấy nhiệt cao trên 60 độ C.",
    ],
    highlights: [
      "Họa tiết sọc thủy thủ cổ điển dệt trực tiếp từ sợi bông chải kỹ bền màu.",
      "Dáng unisex dễ mặc đôi hoặc phối đồ dạo biển, dã ngoại cuối tuần.",
    ],
    description:
      "Lấy cảm hứng từ phong cách dệt sọc thủy thủ vùng biển Hải Phòng, mẫu áo thun kẻ sọc của Xưởng Dệt Bạch Đằng có hai phối màu sọc xanh than trắng và sọc xanh than be thanh lịch. Vải 95% cotton chải kỹ Compact kết hợp 5% spandex ở định lượng 220gsm được dệt trực tiếp từ sợi nhuộm sẵn nên bề mặt phẳng mịn, thấm hút mồ hôi nhanh và không cứng mặt vải như sọc in. Phom Regular unisex cân đối bờ vai, phù hợp cho cả nam và nữ mặc đi cà phê, du lịch biển hoặc phối dưới áo khoác denim. Cổ tròn dệt gân dày 2,2 cm giữ dáng bền bỉ qua nhiều chu kỳ giặt. Nên giặt nước mát dưới 30 độ C, không dùng thuốc tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form"],
    pattern: "phoi-mau",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-bd-at-soc-trangden", "prod-at-xanhthan"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo sọc có bị vặn đường may sườn sau khi giặt không?",
        answer:
          "Vải được dệt kim tròn cân bằng độ xoắn sợi và giặt thử kiểm co rút trước khi cắt rập nên giữ thẳng đường sườn.",
      },
    ],
    wishlistCount: 176,
    salesRank: 32,
    createdAt: "2026-12-02T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 33. Áo thun dài tay Henley Cotton 230gsm Xám than và Xanh rêu ngọc
  {
    id: "prod-bd-at-daitay-henley",
    slug: "ao-thun-dai-tay-henley-cotton-230gsm-xam-than-xanh-ngoc",
    name: "Áo thun dài tay Henley Cotton 230gsm Xám than và Xanh rêu ngọc",
    shortName: "Áo Henley dài tay 230gsm",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nam",
    price: 269000,
    originalPrice: 319000,
    image: "img:apparel/bd-henley-xam",
    gallery: ["img:apparel/bd-henley-xam", "img:apparel/bd-henley-xanhngoc"],
    colors: [
      {
        code: "xamthan",
        name: "Xám than",
        hex: "#505559",
        image: "img:apparel/bd-henley-xam",
      },
      {
        code: "xanhngoc",
        name: "Xanh rêu ngọc",
        hex: "#4e7b7a",
        image: "img:apparel/bd-henley-xanhngoc",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT33",
      [
        {
          code: "xamthan",
          name: "Xám than",
          hex: "#505559",
          image: "img:apparel/bd-henley-xam",
        },
        {
          code: "xanhngoc",
          name: "Xanh rêu ngọc",
          hex: "#4e7b7a",
          image: "img:apparel/bd-henley-xanhngoc",
        },
      ],
      ALL_SIZES,
      269000,
      {
        xamthan: {
          S: 12,
          M: 26,
          L: 31,
          XL: 16,
          "2XL": 7,
        },
        xanhngoc: {
          S: 9,
          M: 20,
          L: 23,
          XL: 12,
          "2XL": 0,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 230,
    fit: "Regular fit dài tay cài 3 cúc",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Cài cúc nẹp cổ và lộn trái trước khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi ngang trên móc vai rộng để giữ dáng tay dài và nẹp cúc thẳng.",
    ],
    highlights: [
      "Nẹp cổ Henley 3 cúc tối giản giúp mở thoáng cổ linh hoạt, lịch sự hơn áo thun cổ tròn.",
      "Định lượng 230gsm dày dặn vừa đủ giữ ấm nhẹ cho thời tiết se lạnh và phòng điều hòa.",
    ],
    description:
      "Áo thun dài tay cổ Henley của Xưởng Dệt Bạch Đằng là lựa chọn cân bằng giữa sự thoải mái của áo thun và nét chỉn chu của áo sơ mi. Sản phẩm dệt từ 95% cotton chải kỹ Compact và 5% spandex ở định lượng 230gsm, bề mặt vải dày dặn, mềm mịn và thoáng khí cho tiết trời thu đông miền Bắc hoặc không gian làm việc có điều hòa. Thiết kế nẹp ngực 3 cúc khuy nhựa mờ đồng màu được gia cố lớp dựng mỏng giúp đứng nẹp không nhăn dúm sau khi giặt. Tay áo dài vừa cổ tay có thể xắn gọn lên cẳng tay khi cần vận động. Hai sắc xám than và xanh rêu ngọc trầm ấm dễ phối cùng quần kaki, quần jean hoặc mặc lót dưới áo khoác gió. Giặt nhẹ dưới 30 độ C, cài cúc trước khi giặt và phơi nơi râm mát. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-bd-at-dentuyen", "prod-dolot-boxer"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo Henley 230gsm mặc mùa thu ở Hà Nội có đủ ấm không?",
        answer:
          "Định lượng 230gsm đủ giữ ấm dễ chịu cho tiết trời 18-26 độ C và dễ mặc kèm áo khoác ngoài khi trời lạnh hơn.",
      },
    ],
    wishlistCount: 229,
    salesRank: 33,
    createdAt: "2026-12-03T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 34. Áo thun dài tay Cotton Compact 230gsm Đỏ đô và Xám tro
  {
    id: "prod-bd-at-daitay-do-soc",
    slug: "ao-thun-dai-tay-cotton-compact-230gsm-do-do-xam-tro",
    name: "Áo thun dài tay Cotton Compact 230gsm Đỏ đô và Xám tro",
    shortName: "Áo dài tay Cotton Đỏ Xám",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 259000,
    image: "img:apparel/bd-daitay-dodo",
    gallery: [
      "img:apparel/bd-daitay-dodo",
      "img:apparel/bd-daitay-xamtro",
      "img:apparel/bd-daitay-xamchi",
    ],
    colors: [
      {
        code: "dodo",
        name: "Đỏ đô",
        hex: "#9c262b",
        image: "img:apparel/bd-daitay-dodo",
      },
      {
        code: "xamtro",
        name: "Xám tro",
        hex: "#7c8287",
        image: "img:apparel/bd-daitay-xamtro",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT34",
      [
        {
          code: "dodo",
          name: "Đỏ đô",
          hex: "#9c262b",
          image: "img:apparel/bd-daitay-dodo",
        },
        {
          code: "xamtro",
          name: "Xám tro",
          hex: "#7c8287",
          image: "img:apparel/bd-daitay-xamtro",
        },
      ],
      ALL_SIZES,
      259000,
      {
        dodo: {
          S: 13,
          M: 25,
          L: 26,
          XL: 14,
          "2XL": 3,
        },
        xamtro: {
          S: 17,
          M: 28,
          L: 24,
          XL: 12,
          "2XL": 0,
        },
      }
    ),
    fabric: "94% Cotton chải kỹ Compact, 6% Spandex",
    gsm: 230,
    fit: "Regular fit ôm nhẹ cánh tay",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ dưới 30 độ C, tách riêng bản màu đỏ đô trong hai lần đầu.",
      "Phơi ngang trên thanh phơi, tránh sấy khô nhiệt cao.",
    ],
    highlights: [
      "Co giãn êm nhờ 6% spandex giúp phần khuỷu tay không bị phồng dão sau cả ngày mặc.",
      "Định lượng 230gsm mềm ấm vừa phải cho văn phòng máy lạnh và tiết trời giao mùa.",
    ],
    description:
      "Áo thun dài tay cổ tròn pha spandex của Xưởng Dệt Bạch Đằng đem lại cảm giác gọn gàng, ấm nhẹ mà vẫn thông thoáng cho những ngày giao mùa hoặc ngồi phòng điều hòa. Vải dệt từ 94% cotton chải kỹ Compact kết hợp 6% spandex ở định lượng 230gsm giúp bề mặt mịn màng, thấm hút mồ hôi tốt và giữ phẳng khuỷu tay không chảy dão. Thiết kế unisex với hai màu đỏ đô trầm ấm và xám tro trung tính dễ mặc riêng hoặc làm lớp áo lót giữ nhiệt dưới áo khoác gió và áo len dệt kim. Đường may phẳng vai và gấu tay chắc chắn, chiều dài tay tiêu chuẩn ôm gọn cổ tay. Nên giặt nước mát dưới 30 độ C, không dùng chất tẩy clo và phơi râm thoáng gió. Hỗ trợ đổi trả miễn phí 7 ngày và đổi kích cỡ tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "co-gian-4-chieu", "giu-form", "thoang-khi"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-bd-at-daitay-henley", "prod-bd-at-dentuyen"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 73,
        measurements: "Ngực 98 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Cửa tay áo dài có bo gân chặt không?",
        answer:
          "Cửa tay may gấp mép hai kim co giãn tự nhiên theo sợi vải, ôm nhẹ cổ tay mà không gây hằn vết.",
      },
    ],
    wishlistCount: 158,
    salesRank: 34,
    createdAt: "2026-12-04T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 35. Áo ba lỗ nữ Cotton Modal 200gsm Trắng, Xám sáng và Đen
  {
    id: "prod-bd-at-balocotton",
    slug: "ao-ba-lo-nu-cotton-modal-200gsm-trang-xam-den",
    name: "Áo ba lỗ nữ Cotton Modal 200gsm Trắng, Xám sáng và Đen",
    shortName: "Áo ba lỗ nữ Cotton Modal",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 139000,
    image: "img:apparel/bd-balo-trang",
    gallery: ["img:apparel/bd-balo-trang", "img:apparel/bd-balo-xam", "img:apparel/bd-balo-den"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f5f6",
        image: "img:apparel/bd-balo-trang",
      },
      {
        code: "xamsang",
        name: "Xám sáng",
        hex: "#b8bec2",
        image: "img:apparel/bd-balo-xam",
      },
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1f2226",
        image: "img:apparel/bd-balo-den",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT35",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f5f6",
          image: "img:apparel/bd-balo-trang",
        },
        {
          code: "xamsang",
          name: "Xám sáng",
          hex: "#b8bec2",
          image: "img:apparel/bd-balo-xam",
        },
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1f2226",
          image: "img:apparel/bd-balo-den",
        },
      ],
      ALL_SIZES,
      139000,
      {
        trang: {
          S: 26,
          M: 34,
          L: 20,
          XL: 10,
          "2XL": 3,
        },
        xamsang: {
          S: 20,
          M: 28,
          L: 18,
          XL: 8,
          "2XL": 0,
        },
        den: {
          S: 24,
          M: 32,
          L: 22,
          XL: 11,
          "2XL": 7,
        },
      }
    ),
    fabric: "50% Cotton chải kỹ, 45% Sợi gỗ sồi Modal, 5% Spandex",
    gsm: 200,
    fit: "Slim fit nữ ôm gọn không lộ dây áo",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Không dùng thuốc tẩy clo và phơi ngang tránh giãn dây vai.",
    ],
    highlights: [
      "Pha 45% sợi gỗ sồi Modal mềm mát, hút ẩm nhanh cho những ngày nắng gắt.",
      "Bản dây vai 3,2 cm che gọn dây áo lót và đường khoét nách vừa vặn không hở rộng.",
    ],
    description:
      "Áo ba lỗ nữ sợi Cotton pha gỗ sồi Modal của Xưởng Dệt Bạch Đằng là món đồ cơ bản linh hoạt để mặc trong áo sơ mi, áo blazer hoặc mặc thoáng mát tại nhà vào mùa hè. Thành phần 50% cotton chải kỹ, 45% sợi Modal và 5% spandex ở định lượng 200gsm mang lại bề mặt vải mềm mịn, thấm hút mồ hôi nhanh và ôm gọn thân người mà không gây bí bách. Bản dây vai rộng 3,2 cm kết hợp đường viền nách may gập phẳng giúp che gọn dây áo trong và hạn chế ma sát khi cử động tay. Ba tông màu cơ bản trắng tinh, xám sáng và đen tuyền dễ kết hợp với hầu hết trang phục trong tủ đồ. Giặt bằng túi lưới dưới 30 độ C, không vắt xoắn mạnh và phơi ngang nơi thoáng mát. Hỗ trợ đổi trả miễn phí trong 7 ngày.",
    sizeChart: TOP_SIZE_CHART,
    material: "modal",
    materialLabel: MATERIAL_LABELS["modal"],
    fitType: "slim",
    occasion: ["hang-ngay", "mac-nha", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "co-gian-4-chieu", "khang-mui"],
    pattern: "gan",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-bd-at-nu-naudat-hong", "prod-bd-at-nu-trang-den"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 50,
        measurements: "Ngực 82 · Eo 63 · Mông 89 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo ba lỗ màu trắng có cần mặc thêm lớp lót không?",
        answer:
          "Vải dệt định lượng 200gsm khá dày dặn; chỉ cần chọn áo lót màu da cùng tông là hoàn toàn kín đáo.",
      },
    ],
    wishlistCount: 215,
    salesRank: 35,
    createdAt: "2026-12-05T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 36. Áo thun Heavyweight 260gsm Cổ tròn Trắng ngà và Kem be
  {
    id: "prod-bd-os-trangnga",
    slug: "ao-thun-heavyweight-260gsm-bach-dang-trang-nga-kem-be",
    name: "Áo thun Heavyweight 260gsm Cổ tròn Trắng ngà và Kem be",
    shortName: "Áo thun 260gsm Trắng ngà Kem",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 249000,
    originalPrice: 289000,
    image: "img:apparel/bd-os-trangnga",
    gallery: [
      "img:apparel/bd-os-trangnga",
      "img:apparel/bd-os-kembe",
      "img:apparel/bd-os-trang-gap",
    ],
    colors: [
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#f2efe9",
        image: "img:apparel/bd-os-trangnga",
      },
      {
        code: "kembe",
        name: "Kem be",
        hex: "#ddd4c5",
        image: "img:apparel/bd-os-kembe",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-OS36",
      [
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#f2efe9",
          image: "img:apparel/bd-os-trangnga",
        },
        {
          code: "kembe",
          name: "Kem be",
          hex: "#ddd4c5",
          image: "img:apparel/bd-os-kembe",
        },
      ],
      ALL_SIZES,
      249000,
      {
        trangnga: {
          S: 16,
          M: 34,
          L: 38,
          XL: 21,
          "2XL": 6,
        },
        kembe: {
          S: 12,
          M: 26,
          L: 29,
          XL: 15,
          "2XL": 3,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize nhẹ vai xuôi đứng dáng",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt máy vòng quay thấp dưới 30 độ C, phơi ngang thân áo để giữ bờ vai phẳng.",
      "Không sấy nóng nhiệt cao để giữ độ dày chắc tay của sợi cotton se đôi.",
    ],
    highlights: [
      "Vải 100% cotton sợi se đôi 260gsm đứng phom rõ rệt, không bám dính vào người.",
      "Bo cổ bản 2,6 cm dày dặn tạo vẻ chỉn chu khi mặc phom rộng.",
    ],
    description:
      "Áo thun Heavyweight 260gsm màu trắng ngà và kem be do Xưởng Dệt Bạch Đằng dệt từ 100% sợi bông se đôi hai chập, cho mặt vải đanh chắc nhưng vẫn thoáng khí nhờ kết cấu dệt thoáng mặt trong. Bo cổ tròn bản dày 2,6 cm ôm sát chân cổ giúp dáng áo rộng vai luôn gọn gàng, không xệ cổ sau nhiều chu kỳ giặt. Thân áo cắt rập oversize nhẹ phù hợp cho cả nam và nữ, che khuyết điểm phần bụng và vai rất hiệu quả mà không quá thùng thình. Hai sắc trắng ngà và kem be ấm dễ phối cùng quần short, quần kaki hoặc quần jogger xám tiêu. Giặt máy vòng quay thấp dưới 30 độ C, không dùng thuốc tẩy clo và phơi ngang thân áo nơi thoáng gió. Sản phẩm hỗ trợ đổi trả miễn phí trong 7 ngày cùng đổi kích cỡ hai chiều tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-trang", "prod-bd-os-xanhreu-xanhthan"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 75,
        measurements: "Ngực 98 · Eo 82 · Mông 97 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo 260gsm có bị cứng và nặng khi mặc cả ngày không?",
        answer:
          "Vải được giặt mềm sinh học trước khi hoàn thiện nên chạm mịn tay, độ dày tạo dáng đứng thoáng khỏi da chứ không gây nặng vai.",
      },
    ],
    wishlistCount: 254,
    salesRank: 36,
    createdAt: "2026-12-06T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 37. Áo thun Oversize Cotton 260gsm nữ Vàng mù tạt
  {
    id: "prod-bd-os-vangmutat",
    slug: "ao-thun-oversize-cotton-260gsm-nu-vang-mu-tat",
    name: "Áo thun Oversize Cotton 260gsm nữ Vàng mù tạt",
    shortName: "Áo Oversize nữ Vàng mù tạt",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-bach-dang",
    gender: "nu",
    price: 249000,
    image: "img:apparel/bd-os-vang-truoc",
    gallery: ["img:apparel/bd-os-vang-truoc", "img:apparel/bd-os-vang-sau"],
    colors: [
      {
        code: "vangmutat",
        name: "Vàng mù tạt",
        hex: "#e6be4c",
        image: "img:apparel/bd-os-vang-truoc",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-OS37",
      [
        {
          code: "vangmutat",
          name: "Vàng mù tạt",
          hex: "#e6be4c",
          image: "img:apparel/bd-os-vang-truoc",
        },
      ],
      ALL_SIZES,
      249000,
      {
        vangmutat: {
          S: 21,
          M: 29,
          L: 23,
          XL: 11,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize vai xuôi tay lỡ thoải mái",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Giặt nước mát dưới 30 độ C, tách riêng khỏi đồ trắng ở hai lần giặt đầu.",
      "Phơi ngang mặt trái nơi râm mát để giữ sắc vàng mù tạt tươi đều.",
    ],
    highlights: [
      "Tông vàng mù tạt tôn da, dễ phối cùng quần jean xanh hoặc quần short trắng.",
      "Phom boxy rộng ngang thân với chiều dài vừa hông gọn gàng cho nữ giới.",
    ],
    description:
      "Áo thun nữ dáng oversize màu vàng mù tạt được Xưởng Dệt Bạch Đằng cắt theo phom boxy thoáng vai, chiều dài cân đối ngang hông để người mặc trông cao ráo mà vẫn thoải mái cử động. Vải 100% cotton sợi se đôi định lượng 260gsm tạo độ đứng dáng rõ nét, thấm hút mồ hôi tự nhiên và ít nhăn khi hoạt động ngoài trời. Tay áo hơi dài tới giữa bắp tay giúp che khuyết điểm gọn gàng, cổ tròn bo bản 2,3 cm ôm đều và giữ phom sau hàng chục lần giặt máy. Sắc vàng mù tạt được nhuộm hoạt tính bền màu, không chói gắt, rất nổi bật khi kết hợp với quần jean cạp cao hoặc chân váy tối màu. Giặt nước mát dưới 30 độ C, không dùng chất tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-bd-os-trangnga", "prod-bd-at-nu-trang-den"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 83 · Eo 64 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo phom boxy rộng ngang có bị dài quá gối không?",
        answer:
          "Chiều dài thân kích cỡ S là 65 cm và M là 67 cm, ngang hông gọn gàng chứ không dài trùm đùi.",
      },
    ],
    wishlistCount: 168,
    salesRank: 37,
    createdAt: "2026-12-07T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 38. Áo thun Heavyweight 260gsm Xanh than và Xanh rêu
  {
    id: "prod-bd-os-xanhreu-xanhthan",
    slug: "ao-thun-heavyweight-260gsm-bach-dang-xanh-than-xanh-reu",
    name: "Áo thun Heavyweight 260gsm Xanh than và Xanh rêu",
    shortName: "Áo thun 260gsm Xanh than Rêu",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 259000,
    image: "img:apparel/bd-os-xanhthan",
    gallery: ["img:apparel/bd-os-xanhthan", "img:apparel/bd-os-xanhreu"],
    colors: [
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#1f2d42",
        image: "img:apparel/bd-os-xanhthan",
      },
      {
        code: "xanhreu",
        name: "Xanh rêu",
        hex: "#6f7848",
        image: "img:apparel/bd-os-xanhreu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-OS38",
      [
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#1f2d42",
          image: "img:apparel/bd-os-xanhthan",
        },
        {
          code: "xanhreu",
          name: "Xanh rêu",
          hex: "#6f7848",
          image: "img:apparel/bd-os-xanhreu",
        },
      ],
      ALL_SIZES,
      259000,
      {
        xanhthan: {
          S: 14,
          M: 28,
          L: 34,
          XL: 19,
          "2XL": 7,
        },
        xanhreu: {
          S: 11,
          M: 24,
          L: 27,
          XL: 14,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize vai xuôi rộng rãi",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy nước mát dưới 30 độ C, tách riêng màu đậm với đồ trắng.",
      "Phơi râm thoáng gió và không sấy nóng trên 60 độ C.",
    ],
    highlights: [
      "Sợi cotton se đôi 260gsm bền chắc, hạn chế bai dão sau hơn 50 lần giặt.",
      "Hai màu trầm nam tính xanh than và xanh rêu dễ phối quần kaki, short hoặc jogger.",
    ],
    description:
      "Phiên bản áo thun Heavyweight 260gsm hai sắc trầm xanh than và xanh rêu của Xưởng Dệt Bạch Đằng hướng đến người yêu thích phong cách tối giản nhưng đòi hỏi chất vải dày dặn, chắc tay. Được dệt từ 100% sợi bông se đôi định lượng 260gsm và xử lý co rút tại xưởng, sản phẩm giữ dáng vai xuôi đứng phom, thấm hút mồ hôi tự nhiên và không lộ nếp gấp sau khi ngồi lâu. Cổ áo bo bản 2,6 cm may viền hai kim chắc chắn, đường chỉ vai thẳng đều hạn chế dão khi treo móc. Form unisex phù hợp cho cả nam và nữ mặc dạo phố, đi học hoặc dã ngoại cuối tuần. Nên lộn trái khi giặt nước mát dưới 30 độ C, tránh thuốc tẩy clo và phơi trong bóng râm để giữ sắc vải đậm sâu. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-bd-os-trangnga", "prod-at-xanhthan"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo 260gsm có bị rút nhiều nếu giặt máy không?",
        answer:
          "Vải đã qua bước tiền co rút bằng hơi nước tại xưởng nên tỷ lệ co sau giặt máy nước mát chỉ dưới 2%.",
      },
    ],
    wishlistCount: 204,
    salesRank: 38,
    createdAt: "2026-12-08T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 39. Combo 3 Áo thun Cotton Compact 220gsm Mặc hằng ngày
  {
    id: "prod-bd-at-combo3",
    slug: "combo-3-ao-thun-cotton-compact-220gsm-hang-ngay",
    name: "Combo 3 Áo thun Cotton Compact 220gsm Mặc hằng ngày",
    shortName: "Combo 3 Áo thun Cotton 220gsm",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-bach-dang",
    gender: "unisex",
    price: 469000,
    originalPrice: 549000,
    image: "img:apparel/bd-combo3-1",
    gallery: ["img:apparel/bd-combo3-1", "img:apparel/bd-combo3-2", "img:apparel/bd-combo3-3"],
    colors: [
      {
        code: "combo-trungtinh",
        name: "Combo Đen / Trắng / Xám",
        hex: "#3f464d",
        image: "img:apparel/bd-combo3-1",
      },
      {
        code: "combo-sacmau",
        name: "Combo Vàng / Rêu / Xanh",
        hex: "#5478a4",
        image: "img:apparel/bd-combo3-2",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "BD-AT39",
      [
        {
          code: "combo-trungtinh",
          name: "Combo Đen / Trắng / Xám",
          hex: "#3f464d",
          image: "img:apparel/bd-combo3-1",
        },
        {
          code: "combo-sacmau",
          name: "Combo Vàng / Rêu / Xanh",
          hex: "#5478a4",
          image: "img:apparel/bd-combo3-2",
        },
      ],
      ALL_SIZES,
      469000,
      {
        "combo-trungtinh": {
          S: 15,
          M: 32,
          L: 36,
          XL: 18,
          "2XL": 7,
        },
        "combo-sacmau": {
          S: 10,
          M: 22,
          L: 25,
          XL: 12,
          "2XL": 3,
        },
      }
    ),
    fabric: "95% Cotton chải kỹ Compact, 5% Spandex",
    gsm: 220,
    fit: "Regular fit gọn vai đồng bộ 3 chiếc",
    origin: "Hải Phòng, Việt Nam",
    careGuide: [
      "Phân loại áo sáng màu và đậm màu trong hai lần giặt đầu dưới 30 độ C.",
      "Phơi mặt trái nơi thoáng gió và tránh sấy nhiệt cao trên 60 độ C.",
    ],
    highlights: [
      "Tiết kiệm 80.000₫ so với mua lẻ từng áo, đủ thay đổi gọn gàng suốt tuần làm việc.",
      "Đồng bộ chất vải Cotton Compact 220gsm chống co rút và bo cổ bền dáng.",
    ],
    description:
      "Bộ 3 áo thun cổ tròn Cotton Compact 220gsm của Xưởng Dệt Bạch Đằng giúp bạn chuẩn bị nhanh tủ đồ cơ bản cho cả tuần với mức giá tiết kiệm hơn mua lẻ. Cả ba chiếc áo trong hộp đều dệt từ 95% cotton chải kỹ Compact pha 5% spandex ở định lượng 220gsm, cho mặt vải mịn, ít xù lông, thấm hút mồ hôi tốt và bo cổ 2,2 cm giữ dáng ổn định. Khách hàng có thể chọn bộ trung tính gồm đen, trắng, xám hoặc bộ sắc màu gồm vàng, rêu, xanh đồng nhất theo kích cỡ từ S đến 2XL. Phom dáng Regular gọn vai thích hợp cho cả nam và nữ mặc đi làm, dạo phố hoặc làm lớp lót dưới áo khoác. Nên tách đồ đậm và sáng ở hai lần giặt đầu dưới 30 độ C, không dùng thuốc tẩy clo. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "thoang-khi", "giu-form", "it-nhan"],
    pattern: "phoi-mau",
    badges: ["ban-chay"],
    isCombo: true,
    bundleIds: ["prod-dolot-boxer", "prod-at-trang"],
    returnEligible: true,
    slaText: "Giao 1-2 ngày · Kho Hải Phòng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Mỗi combo 3 áo có chọn được 3 kích cỡ khác nhau không?",
        answer:
          "Ba chiếc áo trong mỗi bộ đóng hộp đồng nhất theo kích cỡ bạn chọn; trường hợp cần đổi kích cỡ vẫn hỗ trợ đổi hai chiều trong 7 ngày.",
      },
    ],
    wishlistCount: 312,
    salesRank: 39,
    createdAt: "2026-12-09T08:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay", "soi-xanh-nexus"],
  },

  // 40. Áo thun Chạy bộ Dry-Fit 145gsm Cam san hô, Đỏ và Trắng
  {
    id: "prod-sg-df-cam-do-trang",
    slug: "ao-thun-chay-bo-dryfit-145gsm-cam-san-ho-do-trang",
    name: "Áo thun Chạy bộ Dry-Fit 145gsm Cam san hô, Đỏ và Trắng",
    shortName: "Áo Dry-Fit Cam Đỏ Trắng",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 169000,
    originalPrice: 209000,
    image: "img:apparel/sg-df-cam",
    gallery: ["img:apparel/sg-df-cam", "img:apparel/sg-df-do", "img:apparel/sg-df-trang"],
    colors: [
      {
        code: "camsanho",
        name: "Cam san hô",
        hex: "#f26b5b",
        image: "img:apparel/sg-df-cam",
      },
      {
        code: "do",
        name: "Đỏ năng động",
        hex: "#c83232",
        image: "img:apparel/sg-df-do",
      },
      {
        code: "trang",
        name: "Trắng sáng",
        hex: "#f4f6f7",
        image: "img:apparel/sg-df-trang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF40",
      [
        {
          code: "camsanho",
          name: "Cam san hô",
          hex: "#f26b5b",
          image: "img:apparel/sg-df-cam",
        },
        {
          code: "do",
          name: "Đỏ năng động",
          hex: "#c83232",
          image: "img:apparel/sg-df-do",
        },
        {
          code: "trang",
          name: "Trắng sáng",
          hex: "#f4f6f7",
          image: "img:apparel/sg-df-trang",
        },
      ],
      ALL_SIZES,
      169000,
      {
        camsanho: {
          S: 18,
          M: 34,
          L: 36,
          XL: 19,
          "2XL": 7,
        },
        do: {
          S: 12,
          M: 26,
          L: 28,
          XL: 14,
          "2XL": 3,
        },
        trang: {
          S: 15,
          M: 30,
          L: 29,
          XL: 16,
          "2XL": 0,
        },
      }
    ),
    fabric: "88% Polyester tái chế Micro-mesh, 12% Elastane",
    gsm: 145,
    fit: "Athletic fit gọn cơ thể, không bết lưng",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh ngay sau buổi chạy, không dùng nước xả làm bít lỗ thoáng khí.",
      "Phơi gió tự khô trong 45 phút, không sấy nhiệt hoặc là trực tiếp.",
    ],
    highlights: [
      "Trọng lượng siêu nhẹ 145gsm dệt mắt lưới nhỏ đẩy hơi ẩm ra mặt ngoài nhanh.",
      "Đường may chập phẳng 4 kim 6 chỉ ở nách và sườn giảm cọ xát khi chạy dài.",
    ],
    description:
      "Áo thun chạy bộ Dry-Fit 145gsm từ Kho Basic Sài Gòn thiết kế cho khí hậu nóng ẩm với ba tông dễ nhận diện ngoài đường chạy gồm cam san hô, đỏ và trắng sáng. Vải dệt từ 88% polyester tái chế Micro-mesh pha 12% elastane giúp co giãn bốn chiều, thoát mồ hôi nhanh và không bám dính vào lưng khi vận động cường độ cao. Toàn bộ đường ráp nách và sườn sử dụng đường may phẳng 4 kim 6 chỉ hạn chế rát da trong cự ly 10 km đến 21 km. Phom Athletic vừa vặn giúp giảm cản gió, cổ tròn viền mềm nhẹ không cấn gáy. Giặt nước lạnh ngay sau tập, tránh nước xả vải và không là trực tiếp. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["nhanh-kho", "thoang-khi", "co-gian-4-chieu", "khang-mui"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-run", "prod-aokhoac-gio"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 68,
        measurements: "Ngực 95 · Eo 78 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo chạy bộ 145gsm có nhanh khô sau khi giặt tay không?",
        answer:
          "Vải Micro-mesh khô tự nhiên sau khoảng 45 phút phơi gió râm, rất tiện cho người tập luyện hằng ngày.",
      },
    ],
    wishlistCount: 264,
    salesRank: 40,
    createdAt: "2026-11-19T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 41. Áo thun Thể thao Dry-Fit 150gsm Xám chì và Đen tuyền
  {
    id: "prod-sg-df-xam-den",
    slug: "ao-thun-the-thao-dryfit-150gsm-xam-chi-den-tuyen",
    name: "Áo thun Thể thao Dry-Fit 150gsm Xám chì và Đen tuyền",
    shortName: "Áo Dry-Fit Xám chì Đen",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 165000,
    image: "img:apparel/sg-df-xamchi",
    gallery: ["img:apparel/sg-df-xamchi", "img:apparel/sg-df-den"],
    colors: [
      {
        code: "xamchi",
        name: "Xám chì",
        hex: "#50575e",
        image: "img:apparel/sg-df-xamchi",
      },
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1f2326",
        image: "img:apparel/sg-df-den",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF41",
      [
        {
          code: "xamchi",
          name: "Xám chì",
          hex: "#50575e",
          image: "img:apparel/sg-df-xamchi",
        },
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1f2326",
          image: "img:apparel/sg-df-den",
        },
      ],
      ALL_SIZES,
      165000,
      {
        xamchi: {
          S: 20,
          M: 38,
          L: 33,
          XL: 18,
          "2XL": 6,
        },
        den: {
          S: 22,
          M: 41,
          L: 37,
          XL: 20,
          "2XL": 7,
        },
      }
    ),
    fabric: "90% Polyester tái chế Micro-mesh, 10% Elastane",
    gsm: 150,
    fit: "Regular Athletic thoáng vai cho nam và nữ",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh, không dùng chất tẩy hay nước xả vải.",
      "Phơi gió nơi râm mát, không sấy nhiệt cao.",
    ],
    highlights: [
      "Tông xám chì và đen tuyền ít lộ vệt mồ hôi khi tập gym, chạy bộ hoặc đánh cầu lông.",
      "Sợi xử lý hạn chế mùi sau buổi tập kéo dài 60-90 phút.",
    ],
    description:
      "Áo thun thể thao Dry-Fit unisex hai tông xám chì và đen tuyền của Kho Basic Sài Gòn phù hợp cho cả chạy bộ buổi sáng, tập gym và cầu lông. Thành phần 90% polyester tái chế Micro-mesh kết hợp 10% elastane ở định lượng 150gsm cho độ rủ nhẹ, tản nhiệt nhanh và khô thoáng ngay cả trong thời tiết oi bức. Bề mặt vải dệt lỗ thoáng siêu mịn có khả năng hạn chế ám mùi mồ hôi và che vết ẩm tốt hơn các tông sáng. Dáng áo unisex vừa vặn vai, chiều dài thân cân đối từ 68 đến 76 cm giúp vận động vươn tay thoải mái không bị hở lưng. Giặt nước lạnh sau buổi tập, tránh dùng nước xả vải và không ủi trực tiếp. Áp dụng đổi trả miễn phí 7 ngày và giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao", "hang-ngay"],
    sport: ["chay-bo", "gym", "cau-long", "di-bo"],
    fabricFeatures: ["nhanh-kho", "thoang-khi", "khang-mui", "co-gian-4-chieu"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-run", "prod-at-dryfit"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 54,
        measurements: "Ngực 83 · Eo 65 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo thể thao màu đen có bị bạc màu khi chạy ngoài nắng không?",
        answer:
          "Sợi polyester tái chế nhuộm phân tán giữ độ bền màu cao dưới ánh nắng và chịu giặt nước lạnh thường xuyên.",
      },
    ],
    wishlistCount: 238,
    salesRank: 41,
    createdAt: "2026-11-20T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 42. Áo thể thao dài tay Dry-Fit 165gsm Khóa cổ Xám bạc và Tím nhạt
  {
    id: "prod-sg-df-daitay-zip",
    slug: "ao-the-thao-dai-tay-dryfit-165gsm-khoa-co-xam-bac-oai-huong",
    name: "Áo thể thao dài tay Dry-Fit 165gsm Khóa cổ Xám bạc và Tím nhạt",
    shortName: "Áo Dry-Fit dài tay Khóa cổ",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 249000,
    originalPrice: 299000,
    image: "img:apparel/sg-df-daitay-xam",
    gallery: ["img:apparel/sg-df-daitay-xam", "img:apparel/sg-df-daitay-oaihuong"],
    colors: [
      {
        code: "xambac",
        name: "Xám bạc",
        hex: "#b5bcc2",
        image: "img:apparel/sg-df-daitay-xam",
      },
      {
        code: "timnhat",
        name: "Xám tím nhạt",
        hex: "#c8c2ce",
        image: "img:apparel/sg-df-daitay-oaihuong",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF42",
      [
        {
          code: "xambac",
          name: "Xám bạc",
          hex: "#b5bcc2",
          image: "img:apparel/sg-df-daitay-xam",
        },
        {
          code: "timnhat",
          name: "Xám tím nhạt",
          hex: "#c8c2ce",
          image: "img:apparel/sg-df-daitay-oaihuong",
        },
      ],
      ALL_SIZES,
      249000,
      {
        xambac: {
          S: 14,
          M: 26,
          L: 28,
          XL: 15,
          "2XL": 3,
        },
        timnhat: {
          S: 16,
          M: 24,
          L: 19,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "86% Polyester tái chế thoáng khí, 14% Elastane co giãn 4 chiều",
    gsm: 165,
    fit: "Athletic fit dài tay che nắng nhẹ",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Kéo khóa cổ trước khi giặt máy chế độ nhẹ bằng nước lạnh.",
      "Không dùng nước xả vải và không là ủi trực tiếp lên khóa kéo.",
    ],
    highlights: [
      "Khóa kéo 1/4 cổ cao che gió sáng sớm và mở thoáng nhiệt nhanh khi cơ thể ấm lên.",
      "Vải dài tay co giãn 4 chiều che nắng nhẹ cho cánh tay khi chạy bộ hoặc đạp xe.",
    ],
    description:
      "Áo thể thao dài tay Dry-Fit 165gsm của Kho Basic Sài Gòn phù hợp cho các buổi chạy bộ sáng sớm, đạp xe đường dài hoặc giãn cơ ngoài trời. Thành phần 86% polyester tái chế và 14% elastane co giãn 4 chiều giúp ôm nhẹ cánh tay mà không cản trở nhịp đánh tay, đồng thời bảo vệ da khỏi nắng gắt. Cổ đứng có khóa kéo 1/4 kèm miếng che đầu khóa mềm tránh cọ cằm, cho phép điều chỉnh độ thoáng khí linh hoạt trong suốt buổi tập. Hai tông sáng xám bạc và xám tím nhạt ít hấp thụ nhiệt mặt trời và dễ phối cùng quần short chạy bộ hoặc quần legging tập luyện. Giặt nước lạnh, kéo kín khóa trước khi giặt và phơi gió tự khô. Áp dụng đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "dap-xe", "gym"],
    fabricFeatures: ["nhanh-kho", "co-gian-4-chieu", "thoang-khi", "khang-mui"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-short-run", "prod-aokhoac-gio"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 75,
        measurements: "Ngực 98 · Eo 82 · Mông 97 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Mặc áo dài tay 165gsm chạy bộ ở TP.HCM có bị bí không?",
        answer:
          "Vải định lượng 165gsm dệt thoát ẩm nhanh và pha 14% elastane thoáng nhẹ, phù hợp chạy sáng sớm, chiều tối hoặc đạp xe chống nắng.",
      },
    ],
    wishlistCount: 194,
    salesRank: 42,
    createdAt: "2026-11-21T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 43. Áo ba lỗ chạy bộ nam Dry-Fit 130gsm Trắng và Trắng phối đỏ
  {
    id: "prod-sg-df-singlet-nam",
    slug: "ao-ba-lo-chay-bo-nam-dryfit-130gsm-trang-phoi-do",
    name: "Áo ba lỗ chạy bộ nam Dry-Fit 130gsm Trắng và Trắng phối đỏ",
    shortName: "Áo ba lỗ Dry-Fit nam 130gsm",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 139000,
    image: "img:apparel/sg-df-singlet-trang",
    gallery: ["img:apparel/sg-df-singlet-trang", "img:apparel/sg-df-singlet-phoido"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f6f7",
        image: "img:apparel/sg-df-singlet-trang",
      },
      {
        code: "trangdo",
        name: "Trắng phối đỏ",
        hex: "#d64949",
        image: "img:apparel/sg-df-singlet-phoido",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF43",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f6f7",
          image: "img:apparel/sg-df-singlet-trang",
        },
        {
          code: "trangdo",
          name: "Trắng phối đỏ",
          hex: "#d64949",
          image: "img:apparel/sg-df-singlet-phoido",
        },
      ],
      ALL_SIZES,
      139000,
      {
        trang: {
          S: 19,
          M: 36,
          L: 39,
          XL: 21,
          "2XL": 7,
        },
        trangdo: {
          S: 12,
          M: 24,
          L: 27,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "92% Polyester tái chế mắt lưới siêu nhẹ, 8% Elastane",
    gsm: 130,
    fit: "Athletic fit khoét nách thoáng biên độ vai",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh sau buổi tập, tránh dùng nước xả vải.",
      "Phơi gió nơi thoáng mát, không sấy nhiệt cao.",
    ],
    highlights: [
      "Trọng lượng chỉ 130gsm siêu nhẹ giảm tối đa cảm giác vướng víu khi chạy đường dài.",
      "Đường viền nách may gập phẳng chống cọ xát cánh tay và hông.",
    ],
    description:
      "Áo ba lỗ chạy bộ nam siêu nhẹ 130gsm của Kho Basic Sài Gòn thiết kế chuyên biệt cho các buổi chạy nắng nóng, tập thể lực tại phòng gym hoặc thi đấu phong trào. Chất vải 92% polyester tái chế dệt mắt lưới thoáng khí kết hợp 8% elastane giúp đẩy mồ hôi bay hơi nhanh và khô ráo chỉ sau vài chục phút phơi gió. Đường khoét nách cắt theo biên độ đánh tay tự nhiên, viền cổ và nách may phẳng hạn chế ma sát da khi tập cường độ cao. Có hai lựa chọn trắng tinh tối giản và trắng phối đỏ thể thao nổi bật, dễ kết hợp cùng quần short chạy bộ 5 inch. Giặt nước lạnh, không dùng thuốc tẩy hay nước xả vải. Hỗ trợ đổi trả miễn phí 7 ngày và giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao"],
    sport: ["chay-bo", "gym"],
    fabricFeatures: ["nhanh-kho", "thoang-khi", "khang-mui"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-run", "prod-tat-cothap"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 97 · Eo 79 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Khoét nách áo singlet có bị rộng quá lộ sườn không?",
        answer:
          "Vòng nách được cắt gọn theo form chạy bộ tiêu chuẩn, đủ thoáng đánh tay mà không trễ quá sâu xuống hông.",
      },
    ],
    wishlistCount: 187,
    salesRank: 43,
    createdAt: "2026-11-22T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 44. Áo ba lỗ chạy bộ nữ Dry-Fit 135gsm Xanh than, Xanh coban và Hồng
  {
    id: "prod-sg-df-nu-chaybo",
    slug: "ao-ba-lo-chay-bo-nu-dryfit-135gsm-xanh-than-coban-hong",
    name: "Áo ba lỗ chạy bộ nữ Dry-Fit 135gsm Xanh than, Xanh coban và Hồng",
    shortName: "Áo ba lỗ chạy bộ nữ Dry-Fit",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "nu",
    price: 149000,
    image: "img:apparel/sg-df-nu-xanhthan",
    gallery: [
      "img:apparel/sg-df-nu-xanhthan",
      "img:apparel/sg-df-nu-coban",
      "img:apparel/sg-df-nu-hong",
    ],
    colors: [
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#253447",
        image: "img:apparel/sg-df-nu-xanhthan",
      },
      {
        code: "coban",
        name: "Xanh coban",
        hex: "#1b36b8",
        image: "img:apparel/sg-df-nu-coban",
      },
      {
        code: "hong",
        name: "Hồng cánh sen",
        hex: "#e54f94",
        image: "img:apparel/sg-df-nu-hong",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF44",
      [
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#253447",
          image: "img:apparel/sg-df-nu-xanhthan",
        },
        {
          code: "coban",
          name: "Xanh coban",
          hex: "#1b36b8",
          image: "img:apparel/sg-df-nu-coban",
        },
        {
          code: "hong",
          name: "Hồng cánh sen",
          hex: "#e54f94",
          image: "img:apparel/sg-df-nu-hong",
        },
      ],
      ALL_SIZES,
      149000,
      {
        xanhthan: {
          S: 24,
          M: 32,
          L: 20,
          XL: 10,
          "2XL": 3,
        },
        coban: {
          S: 18,
          M: 27,
          L: 17,
          XL: 8,
          "2XL": 0,
        },
        hong: {
          S: 21,
          M: 29,
          L: 19,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "90% Polyester tái chế Micro-mesh, 10% Elastane",
    gsm: 135,
    fit: "Athletic fit nữ suông nhẹ thoáng bụng",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh trong túi giặt lưới, không dùng nước xả làm giảm khả năng thoát ẩm.",
      "Phơi gió nơi thoáng mát, vải tự khô nhanh không cần sấy.",
    ],
    highlights: [
      "Định lượng siêu nhẹ 135gsm thoáng mát, thân áo suông nhẹ không bó sát gây bí.",
      "Ba màu xanh than, xanh coban và hồng cánh sen bền sắc khi chạy ngoài trời.",
    ],
    description:
      "Áo ba lỗ chạy bộ nữ Dry-Fit 135gsm của Kho Basic Sài Gòn mang lại cảm giác nhẹ bẫng cho các buổi chạy công viên, tập aerobic và cầu lông. Thành phần 90% polyester tái chế Micro-mesh và 10% elastane co giãn linh hoạt giúp thấm hút mồ hôi và khô thoáng nhanh trong thời tiết nóng ẩm phía Nam. Phom áo nữ có độ suông nhẹ ở eo, chiều dài qua cạp quần tạo sự kín đáo khi vươn người hoặc giãn cơ. Cổ tròn cao vừa phải và dây vai bản gọn ôm êm, che tốt dây áo thể thao bên trong. Khuyến nghị giặt nước lạnh ngay sau buổi tập, tránh thuốc tẩy và nước xả vải. Sản phẩm hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "polyester-dryfit",
    materialLabel: MATERIAL_LABELS["polyester-dryfit"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "gym", "cau-long"],
    fabricFeatures: ["nhanh-kho", "thoang-khi", "co-gian-4-chieu", "khang-mui"],
    pattern: "det-lo",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-sg-sr-nu-5inch", "prod-tat-cothap"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 82 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo ba lỗ chạy bộ nữ có kèm mút ngực không?",
        answer:
          "Áo là lớp ngoài một lớp siêu nhẹ 135gsm không mút để người mặc chủ động phối với áo lót thể thao phù hợp cường độ vận động.",
      },
    ],
    wishlistCount: 208,
    salesRank: 44,
    createdAt: "2026-11-23T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 45. Áo ba lỗ tập gym nữ Dry-Fit 170gsm Đen, Xám sáng và Xám tiêu
  {
    id: "prod-sg-df-gym-nu",
    slug: "ao-ba-lo-tap-gym-nu-dryfit-170gsm-den-xam-sang-xam-tieu",
    name: "Áo ba lỗ tập gym nữ Dry-Fit 170gsm Đen, Xám sáng và Xám tiêu",
    shortName: "Áo gym nữ Dry-Fit 170gsm",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "nu",
    price: 179000,
    image: "img:apparel/sg-df-gym-den",
    gallery: [
      "img:apparel/sg-df-gym-den",
      "img:apparel/sg-df-gym-xamsang",
      "img:apparel/sg-df-gym-xamtieu",
    ],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1d2125",
        image: "img:apparel/sg-df-gym-den",
      },
      {
        code: "xamsang",
        name: "Xám sáng",
        hex: "#c3c9ce",
        image: "img:apparel/sg-df-gym-xamsang",
      },
      {
        code: "xamtieu",
        name: "Xám tiêu",
        hex: "#767e85",
        image: "img:apparel/sg-df-gym-xamtieu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF45",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1d2125",
          image: "img:apparel/sg-df-gym-den",
        },
        {
          code: "xamsang",
          name: "Xám sáng",
          hex: "#c3c9ce",
          image: "img:apparel/sg-df-gym-xamsang",
        },
        {
          code: "xamtieu",
          name: "Xám tiêu",
          hex: "#767e85",
          image: "img:apparel/sg-df-gym-xamtieu",
        },
      ],
      ALL_SIZES,
      179000,
      {
        den: {
          S: 25,
          M: 34,
          L: 22,
          XL: 10,
          "2XL": 3,
        },
        xamsang: {
          S: 19,
          M: 26,
          L: 18,
          XL: 8,
          "2XL": 0,
        },
        xamtieu: {
          S: 16,
          M: 23,
          L: 15,
          XL: 7,
          "2XL": 7,
        },
      }
    ),
    fabric: "82% Polyamide co giãn 4 chiều, 18% Elastane",
    gsm: 170,
    fit: "Slim athletic ôm gọn thân, lưng chữ Y",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh trong túi giặt lưới sau mỗi buổi tập, không dùng nước xả vải.",
      "Phơi gió nơi râm mát, tránh sấy nóng làm giảm đàn hồi sợi elastane.",
    ],
    highlights: [
      "Tỷ lệ 18% elastane đàn hồi chắc tay, giữ thân áo gọn gàng khi nâng tạ và squat.",
      "Thiết kế lưng chữ Y khoe gọn xương bả vai, thoáng lưng tối đa.",
    ],
    description:
      "Áo ba lỗ tập gym nữ lưng chữ Y của Kho Basic Sài Gòn sử dụng chất liệu 82% polyamide mịn mát pha 18% elastane ở định lượng 170gsm, mang lại độ ôm nâng đỡ gọn gàng mà không gây gò bó nhịp thở. Mặt vải trơn mịn hạn chế ma sát với thanh tạ hay dây kháng lực, thấm hút và giải phóng hơi ẩm nhanh trong suốt buổi tập gym, pilates hoặc cardio. Thiết kế lưng chữ Y tạo khoảng thoáng ở bả vai giúp dễ dàng thực hiện các động tác kéo lưng và đẩy vai. Ba tông trung tính đen tuyền, xám sáng và xám tiêu dễ phối với quần legging hoặc quần short chạy bộ. Giặt nước lạnh trong túi lưới, tránh nước xả và không sấy nhiệt cao. Áp dụng đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "slim",
    occasion: ["the-thao"],
    sport: ["gym", "chay-bo"],
    fabricFeatures: ["co-gian-4-chieu", "nhanh-kho", "thoang-khi", "giu-form"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-sg-sr-nu-5inch", "prod-sg-df-yem-nu"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 54,
        measurements: "Ngực 84 · Eo 64 · Mông 92 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo tập gym 170gsm có bị cuộn gấu lên khi giơ tay cao không?",
        answer:
          "Gấu áo may bản 2 cm ôm vừa hông kết hợp 18% elastane đàn hồi giúp cố định tốt thân áo trong các bài tập tay cao.",
      },
    ],
    wishlistCount: 221,
    salesRank: 45,
    createdAt: "2026-11-24T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 46. Áo ba lỗ thể thao nữ Cổ yếm Dry-Fit 160gsm Đen và Xám
  {
    id: "prod-sg-df-yem-nu",
    slug: "ao-ba-lo-the-thao-nu-co-yem-dryfit-den-xam",
    name: "Áo ba lỗ thể thao nữ Cổ yếm Dry-Fit 160gsm Đen và Xám",
    shortName: "Áo thể thao nữ Cổ yếm",
    categorySlug: "the-thao-dryfit",
    categoryName: "Thể thao Dry-Fit",
    shopId: "shop-sai-gon",
    gender: "nu",
    price: 169000,
    image: "img:apparel/sg-df-yem-den",
    gallery: ["img:apparel/sg-df-yem-den", "img:apparel/sg-df-yem-xam"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#202428",
        image: "img:apparel/sg-df-yem-den",
      },
      {
        code: "xam",
        name: "Xám khói",
        hex: "#798086",
        image: "img:apparel/sg-df-yem-xam",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-DF46",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#202428",
          image: "img:apparel/sg-df-yem-den",
        },
        {
          code: "xam",
          name: "Xám khói",
          hex: "#798086",
          image: "img:apparel/sg-df-yem-xam",
        },
      ],
      ALL_SIZES,
      169000,
      {
        den: {
          S: 20,
          M: 28,
          L: 19,
          XL: 9,
          "2XL": 0,
        },
        xam: {
          S: 17,
          M: 24,
          L: 16,
          XL: 7,
          "2XL": 0,
        },
      }
    ),
    fabric: "85% Polyamide thoáng mát, 15% Elastane",
    gsm: 160,
    fit: "Athletic fit nữ cổ yếm gọn vai",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh trong túi giặt lưới, không dùng thuốc tẩy hoặc nước xả vải.",
      "Phơi gió nơi thoáng mát, không là trực tiếp.",
    ],
    highlights: [
      "Lưng khoét chữ T tạo sự thoáng mát cho vùng lưng khi tập yoga, giãn cơ và gym.",
      "Sợi polyamide 160gsm mịn mát, co giãn 4 chiều không nhăn nhàu.",
    ],
    description:
      "Áo ba lỗ thể thao nữ cổ yếm lưng khoét chữ T của Kho Basic Sài Gòn hướng đến sự linh hoạt cho cả phòng gym, lớp yoga lẫn chạy bộ nhẹ. Vải dệt từ 85% polyamide và 15% elastane ở định lượng 160gsm mang lại bề mặt mát mịn, thấm hút nhanh và độ hồi phục phom cao sau nhiều lần vận động mạnh. Đường may phẳng toàn thân giảm ma sát vùng vai và nách, chiều dài áo ngang eo dưới gọn gàng khi phối cùng quần cạp cao. Hai sắc cơ bản đen tuyền và xám khói giúp dễ dàng luân phiên suốt tuần tập luyện mà không lo lỗi mốt. Nên giặt nước lạnh trong túi lưới, tránh nước xả vải và phơi râm. Sản phẩm hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "athletic",
    occasion: ["the-thao"],
    sport: ["gym", "chay-bo", "di-bo"],
    fabricFeatures: ["co-gian-4-chieu", "nhanh-kho", "thoang-khi"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-sg-df-gym-nu", "prod-sg-sr-nu-5inch"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo có bị xù lông sau khi giặt máy không?",
        answer:
          "Sợi polyamide filament trơn liền mạch nên gần như không xù lông khi giặt trong túi lưới bằng nước lạnh.",
      },
    ],
    wishlistCount: 159,
    salesRank: 46,
    createdAt: "2026-11-25T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 47. Quần Short Chạy bộ 5 inch 118gsm Đen tuyền và Xám sáng
  {
    id: "prod-sg-sr-5inch-den-xam",
    slug: "quan-short-chay-bo-5-inch-118gsm-den-tuyen-xam-sang",
    name: "Quần Short Chạy bộ 5 inch 118gsm Đen tuyền và Xám sáng",
    shortName: "Quần Short Chạy bộ 5 inch",
    categorySlug: "short-chay-bo",
    categoryName: "Short chạy bộ 5 inch",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 229000,
    originalPrice: 269000,
    image: "img:apparel/sg-sr-den",
    gallery: ["img:apparel/sg-sr-den", "img:apparel/sg-sr-xamsang"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1d2024",
        image: "img:apparel/sg-sr-den",
      },
      {
        code: "xamsang",
        name: "Xám sáng",
        hex: "#c6ccd0",
        image: "img:apparel/sg-sr-xamsang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SR47",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1d2024",
          image: "img:apparel/sg-sr-den",
        },
        {
          code: "xamsang",
          name: "Xám sáng",
          hex: "#c6ccd0",
          image: "img:apparel/sg-sr-xamsang",
        },
      ],
      ALL_SIZES,
      229000,
      {
        den: {
          S: 20,
          M: 38,
          L: 42,
          XL: 23,
          "2XL": 6,
        },
        xamsang: {
          S: 15,
          M: 29,
          L: 31,
          XL: 16,
          "2XL": 7,
        },
      }
    ),
    fabric: "90% Polyamide co giãn 4 chiều, 10% Elastane",
    gsm: 118,
    fit: "Active fit 5 inch xẻ tà hai bên",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh, kéo kín khóa túi sau lưng trước khi giặt máy.",
      "Không dùng chất làm mềm vải và không là ủi trực tiếp.",
    ],
    highlights: [
      "Vải siêu nhẹ 118gsm trượt nước nhẹ, xẻ tà 4 cm cho bước sải chân dài không vướng đùi.",
      "Cạp chun bản 4 cm êm bụng kèm dây rút trong và túi khóa kéo sau lưng đựng chìa khóa.",
    ],
    description:
      "Quần short chạy bộ nam 5 inch hai tông đen tuyền và xám sáng của Kho Basic Sài Gòn hoàn thiện trên nền vải 90% polyamide pha 10% elastane định lượng siêu nhẹ 118gsm. Chất vải co giãn 4 chiều, bề mặt trơn mát không bết dính khi đổ mồ hôi và khô nhanh sau khoảng 40 phút phơi gió. Gấu ống xẻ tà 4 cm hai bên giúp mở rộng biên độ sải chân khi chạy tốc độ hoặc tập squat, trong khi túi khóa kéo sau lưng rộng 14 cm giữ chắc chìa khóa, thẻ gửi xe và gói gel năng lượng. Cạp chun bản 4 cm có dây rút giấu trong hạn chế xô lệch suốt buổi tập. Giặt nước lạnh, không dùng nước xả vải và phơi râm. Áp dụng đổi trả miễn phí 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["nhanh-kho", "co-gian-4-chieu", "thoang-khi", "truot-nuoc"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-dryfit", "prod-sg-df-cam-do-trang"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 70,
        measurements: "Eo 79 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Túi khóa kéo sau lưng có đựng vừa điện thoại 6,5 inch không?",
        answer:
          "Túi sau thiết kế 14 × 8 cm để đựng thẻ xe, chìa khóa và gel năng lượng không bị lắc nảy; hai túi sườn lưới đựng được điện thoại khi đi bộ.",
      },
    ],
    wishlistCount: 278,
    salesRank: 47,
    createdAt: "2026-11-26T09:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 48. Quần Short Chạy bộ nữ 4 inch 115gsm Xám, Xanh dương và Hồng đậm
  {
    id: "prod-sg-sr-nu-5inch",
    slug: "quan-short-chay-bo-nu-4-inch-115gsm-xam-xanh-hong",
    name: "Quần Short Chạy bộ nữ 4 inch 115gsm Xám, Xanh dương và Hồng đậm",
    shortName: "Quần Short chạy bộ nữ 4 inch",
    categorySlug: "short-chay-bo",
    categoryName: "Short chạy bộ 5 inch",
    shopId: "shop-sai-gon",
    gender: "nu",
    price: 219000,
    image: "img:apparel/sg-sr-nu-xamhong",
    gallery: [
      "img:apparel/sg-sr-nu-xamhong",
      "img:apparel/sg-sr-nu-xanhdatroi",
      "img:apparel/sg-sr-nu-hongdam",
    ],
    colors: [
      {
        code: "xamhong",
        name: "Xám viền hồng",
        hex: "#5a626a",
        image: "img:apparel/sg-sr-nu-xamhong",
      },
      {
        code: "xanhdatroi",
        name: "Xanh da trời",
        hex: "#6aa2c8",
        image: "img:apparel/sg-sr-nu-xanhdatroi",
      },
      {
        code: "hongdam",
        name: "Hồng đậm",
        hex: "#df3f78",
        image: "img:apparel/sg-sr-nu-hongdam",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SR48",
      [
        {
          code: "xamhong",
          name: "Xám viền hồng",
          hex: "#5a626a",
          image: "img:apparel/sg-sr-nu-xamhong",
        },
        {
          code: "xanhdatroi",
          name: "Xanh da trời",
          hex: "#6aa2c8",
          image: "img:apparel/sg-sr-nu-xanhdatroi",
        },
        {
          code: "hongdam",
          name: "Hồng đậm",
          hex: "#df3f78",
          image: "img:apparel/sg-sr-nu-hongdam",
        },
      ],
      ALL_SIZES,
      219000,
      {
        xamhong: {
          S: 22,
          M: 30,
          L: 19,
          XL: 9,
          "2XL": 0,
        },
        xanhdatroi: {
          S: 18,
          M: 25,
          L: 16,
          XL: 7,
          "2XL": 3,
        },
        hongdam: {
          S: 20,
          M: 27,
          L: 18,
          XL: 8,
          "2XL": 0,
        },
      }
    ),
    fabric: "90% Polyamide siêu nhẹ, 10% Elastane kèm lớp lót lưới thoáng",
    gsm: 115,
    fit: "Active fit nữ dài 4 inch thoáng đùi",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh trong túi giặt lưới, không dùng nước xả làm giảm thoát ẩm.",
      "Phơi gió nơi râm mát, không là trực tiếp.",
    ],
    highlights: [
      "Tích hợp quần lót lưới mềm bên trong giúp vận động tự tin, không lo hở khi giãn cơ.",
      "Định lượng siêu nhẹ 115gsm khô nhanh và có túi nhỏ giấu trong cạp đựng chìa khóa.",
    ],
    description:
      "Quần short chạy bộ nữ 4 inch của Kho Basic Sài Gòn được may từ vải polyamide siêu nhẹ 115gsm pha 10% elastane, tích hợp lớp lót lưới thoáng khí bên trong giúp người chạy yên tâm sải bước và giãn cơ ngoài trời. Gấu quần bo cong hai bên giúp kéo dài tỷ lệ chân và không cấn đùi khi nâng gối cao. Cạp chun bản vừa 3,5 cm có dây rút chỉnh gọn eo cùng túi nhỏ ẩn phía sau cạp đựng chìa khóa hoặc tiền lẻ. Ba phiên bản xám viền hồng, xanh da trời và hồng đậm nổi bật dễ phối cùng áo ba lỗ Dry-Fit. Giặt nước lạnh trong túi lưới, không dùng nước xả vải và phơi gió tự khô. Áp dụng đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: BOTTOM_SIZE_CHART,
    isNew: true,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "athletic",
    occasion: ["the-thao"],
    sport: ["chay-bo", "gym", "cau-long"],
    fabricFeatures: ["nhanh-kho", "co-gian-4-chieu", "thoang-khi", "truot-nuoc"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-sg-df-nu-chaybo", "prod-sg-df-gym-nu"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 51,
        measurements: "Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Lớp lót lưới bên trong có gây hằn viền khi chạy lâu không?",
        answer:
          "Lớp lót may phẳng Flatlock với viền chun mảnh co giãn êm, hạn chế tối đa cọ xát vùng bẹn khi chạy đường dài.",
      },
    ],
    wishlistCount: 201,
    salesRank: 48,
    createdAt: "2026-11-27T09:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 49. Áo khoác Gió gấp gọn Ripstop 95gsm Xanh rêu xám và Vàng chanh
  {
    id: "prod-sg-ak-reuzip-vangchanh",
    slug: "ao-khoac-gio-gap-gon-ripstop-xanh-reu-xam-vang-chanh",
    name: "Áo khoác Gió gấp gọn Ripstop 95gsm Xanh rêu xám và Vàng chanh",
    shortName: "Áo khoác Gió Rêu Vàng chanh",
    categorySlug: "ao-khoac-gio",
    categoryName: "Áo khoác gió gấp gọn",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 449000,
    originalPrice: 519000,
    image: "img:apparel/sg-ak-reuzip",
    gallery: ["img:apparel/sg-ak-reuzip", "img:apparel/sg-ak-vangchanh"],
    colors: [
      {
        code: "reuxam",
        name: "Xanh rêu xám",
        hex: "#6f7265",
        image: "img:apparel/sg-ak-reuzip",
      },
      {
        code: "vangchanh",
        name: "Vàng chanh",
        hex: "#b8cf32",
        image: "img:apparel/sg-ak-vangchanh",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK49",
      [
        {
          code: "reuxam",
          name: "Xanh rêu xám",
          hex: "#6f7265",
          image: "img:apparel/sg-ak-reuzip",
        },
        {
          code: "vangchanh",
          name: "Vàng chanh",
          hex: "#b8cf32",
          image: "img:apparel/sg-ak-vangchanh",
        },
      ],
      ALL_SIZES,
      449000,
      {
        reuxam: {
          S: 11,
          M: 24,
          L: 27,
          XL: 14,
          "2XL": 7,
        },
        vangchanh: {
          S: 8,
          M: 17,
          L: 19,
          XL: 10,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Nylon Ripstop mờ trượt nước nhẹ (PFC-free)",
    gsm: 95,
    fit: "Relaxed fit có mũ và túi khóa kéo ngực",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Kéo kín khóa kéo trước khi giặt nước lạnh chế độ nhẹ.",
      "Không dùng nước xả vải và không là trực tiếp để bảo toàn lớp trượt nước bề mặt.",
    ],
    highlights: [
      "Nặng chỉ 220 gram toàn áo, gấp gọn vào túi hông mang theo ba lô hoặc cốp xe.",
      "Túi ngực khóa kéo chống nước nhẹ đựng điện thoại, bản vàng chanh tăng độ nhận diện khi chạy đêm.",
    ],
    description:
      "Áo khoác gió gấp gọn có mũ của Kho Basic Sài Gòn hoàn thiện từ vải 100% Nylon Ripstop dệt ô vuông chống xé rách ở định lượng 95gsm, phủ lớp trượt nước PFC-free thân thiện môi trường. Trọng lượng toàn áo chỉ khoảng 220 gram giúp người mặc chắn gió, che nắng và chống mưa phùn nhẹ 10-15 phút mà không nặng vai. Thiết kế gồm túi ngực khóa kéo tiện lấy điện thoại, hai túi sườn sâu và bo tay chun mảnh chắn gió lùa. Phiên bản xanh rêu xám dễ mặc hằng ngày đi làm, trong khi màu vàng chanh giúp tăng khả năng nhận diện khi chạy bộ sáng sớm hoặc đạp xe buổi tối. Kéo khóa kín trước khi giặt nước lạnh, tránh dùng nước xả vải và phơi râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "relaxed",
    occasion: ["the-thao", "du-lich", "hang-ngay"],
    sport: ["chay-bo", "dap-xe", "di-bo"],
    fabricFeatures: ["truot-nuoc", "nhanh-kho", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-dryfit", "prod-sg-sr-5inch-den-xam"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 74,
        measurements: "Ngực 98 · Eo 82 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo khoác gió có lỗ thông hơi sau lưng không?",
        answer:
          "Lưng áo có khe thoáng khí ẩn lót lưới nhỏ giúp thoát hơi nóng khi đạp xe hoặc chạy bộ ngoài trời.",
      },
    ],
    wishlistCount: 256,
    salesRank: 49,
    createdAt: "2026-11-28T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "soi-xanh-nexus"],
  },

  // 50. Áo khoác Gió phối màu Ripstop 105gsm Xanh ngọc và Xanh than
  {
    id: "prod-sg-ak-phoimau",
    slug: "ao-khoac-gio-phoi-mau-ripstop-xanh-ngoc-xanh-than",
    name: "Áo khoác Gió phối màu Ripstop 105gsm Xanh ngọc và Xanh than",
    shortName: "Áo khoác Gió Phối màu",
    categorySlug: "ao-khoac-gio",
    categoryName: "Áo khoác gió gấp gọn",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 469000,
    image: "img:apparel/sg-ak-phoixanh",
    gallery: ["img:apparel/sg-ak-phoixanh", "img:apparel/sg-ak-xanhthantrang"],
    colors: [
      {
        code: "xanhngoc",
        name: "Xanh ngọc phối xám",
        hex: "#286e75",
        image: "img:apparel/sg-ak-phoixanh",
      },
      {
        code: "xanhthan",
        name: "Xanh than phối trắng",
        hex: "#254b6e",
        image: "img:apparel/sg-ak-xanhthantrang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK50",
      [
        {
          code: "xanhngoc",
          name: "Xanh ngọc phối xám",
          hex: "#286e75",
          image: "img:apparel/sg-ak-phoixanh",
        },
        {
          code: "xanhthan",
          name: "Xanh than phối trắng",
          hex: "#254b6e",
          image: "img:apparel/sg-ak-xanhthantrang",
        },
      ],
      ALL_SIZES,
      469000,
      {
        xanhngoc: {
          S: 10,
          M: 21,
          L: 24,
          XL: 13,
          "2XL": 3,
        },
        xanhthan: {
          S: 14,
          M: 25,
          L: 22,
          XL: 11,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Nylon Ripstop trượt nước nhẹ, lót lưới thân áo thoáng khí",
    gsm: 105,
    fit: "Relaxed unisex có mũ trùm dây rút",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ nước lạnh, kéo kín khóa và không vắt xoắn mạnh.",
      "Phơi trên móc nơi thoáng gió, không dùng nước xả hay sấy nóng.",
    ],
    highlights: [
      "Mảng phối màu hai tông nổi bật theo phong cách thể thao đường phố, dễ mặc cho cả nam và nữ.",
      "Lót lưới mảnh bên trong thân áo tránh cảm giác vải gió dính da khi trời ẩm.",
    ],
    description:
      "Áo khoác gió phối màu hai tông của Kho Basic Sài Gòn kết hợp lớp vỏ 100% Nylon Ripstop định lượng 105gsm trượt nước nhẹ cùng lớp lót lưới mảnh thoáng khí bên trong thân áo. Thiết kế mũ trùm có dây rút điều chỉnh ôm đầu khi chạy xe máy hoặc đi dã ngoại gặp gió mạnh, nẹp che khóa kéo giúp hạn chế nước mưa phùn thấm qua răng khóa. Phom Relaxed unisex rộng rãi vừa đủ để khoác ngoài áo thun 220gsm hay áo oversize 260gsm mà không bị cấn vai. Hai phối màu xanh ngọc phối xám và xanh than phối trắng tươi trẻ, bền sắc qua nhiều lần giặt. Kéo kín khóa trước khi giặt nước lạnh, tránh dùng nước xả vải và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "relaxed",
    occasion: ["hang-ngay", "du-lich", "the-thao"],
    sport: ["di-bo", "dap-xe"],
    fabricFeatures: ["truot-nuoc", "thoang-khi", "nhanh-kho"],
    pattern: "phoi-mau",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-at-oversize", "prod-short-daily"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo có lớp lót lưới mặc trưa nắng ở TP.HCM có nóng không?",
        answer:
          "Lớp lót lưới tạo khe hở lưu thông khí giữa da và vỏ nylon, hạn chế dính mồ hôi hơn áo gió không lót.",
      },
    ],
    wishlistCount: 214,
    salesRank: 50,
    createdAt: "2026-11-29T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "co-ban-hang-ngay"],
  },

  // 51. Áo khoác Gió trượt nước Ripstop 100gsm Be sáng và Vàng nghệ
  {
    id: "prod-sg-ak-besang-vang",
    slug: "ao-khoac-gio-truot-nuoc-ripstop-100gsm-be-sang-vang-nghe",
    name: "Áo khoác Gió trượt nước Ripstop 100gsm Be sáng và Vàng nghệ",
    shortName: "Áo khoác Gió Be Vàng nghệ",
    categorySlug: "ao-khoac-gio",
    categoryName: "Áo khoác gió gấp gọn",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 439000,
    image: "img:apparel/sg-ak-besang",
    gallery: ["img:apparel/sg-ak-besang", "img:apparel/sg-ak-vangnghe"],
    colors: [
      {
        code: "besang",
        name: "Be sáng",
        hex: "#d4cec2",
        image: "img:apparel/sg-ak-besang",
      },
      {
        code: "vangnghe",
        name: "Vàng nghệ",
        hex: "#d68c28",
        image: "img:apparel/sg-ak-vangnghe",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK51",
      [
        {
          code: "besang",
          name: "Be sáng",
          hex: "#d4cec2",
          image: "img:apparel/sg-ak-besang",
        },
        {
          code: "vangnghe",
          name: "Vàng nghệ",
          hex: "#d68c28",
          image: "img:apparel/sg-ak-vangnghe",
        },
      ],
      ALL_SIZES,
      439000,
      {
        besang: {
          S: 13,
          M: 24,
          L: 20,
          XL: 10,
          "2XL": 3,
        },
        vangnghe: {
          S: 11,
          M: 19,
          L: 18,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Nylon Ripstop phủ trượt nước PFC-free",
    gsm: 100,
    fit: "Relaxed fit unisex cổ cao chắn gió",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Lau vết bẩn nhẹ bằng khăn ẩm hoặc giặt nước lạnh chế độ nhẹ.",
      "Không tẩy clo, không dùng nước xả và phơi nơi thoáng gió.",
    ],
    highlights: [
      "Tông be sáng và vàng nghệ nổi bật dưới trời mưa nhẹ hoặc du lịch vùng cao.",
      "Mặt vải lì không phát tiếng sột soạt mạnh, gấp gọn nhanh vào túi mang theo.",
    ],
    description:
      "Áo khoác gió trượt nước tông be sáng và vàng nghệ của Kho Basic Sài Gòn thiết kế cho những chuyến du lịch dã ngoại, chạy xe đi làm buổi sáng và thời tiết thất thường hai mùa mưa nắng. Lớp vỏ 100% Nylon Ripstop định lượng 100gsm xử lý bề mặt mờ giúp giảm tiếng sột soạt, chắn gió hiệu quả và trượt giọt nước mưa phùn nhanh chóng. Cổ áo dựng cao 6 cm kèm nút bấm cố định nẹp khóa giúp giữ ấm cổ khi di chuyển ngoài trời, hai túi hông có nắp đậy chống rơi đồ. Phom dáng unisex vừa vặn cho cả nam và nữ mặc ngoài áo thun hoặc áo polo. Khuyến nghị giặt nước lạnh, tránh dùng chất làm mềm vải và không sấy nhiệt cao. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "the-thao"],
    sport: ["di-bo", "dap-xe"],
    fabricFeatures: ["truot-nuoc", "nhanh-kho", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-short-daily", "prod-at-oversize"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu be sáng có dễ bám bụi bẩn khi đi mưa không?",
        answer:
          "Lớp phủ trượt nước PFC-free giúp hạn chế bám bùn loãng; phần lớn vết bắn nhẹ có thể lau sạch ngay bằng khăn ẩm.",
      },
    ],
    wishlistCount: 179,
    salesRank: 51,
    createdAt: "2026-11-30T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen", "co-ban-hang-ngay"],
  },

  // 52. Áo khoác Gió chạy bộ siêu nhẹ 90gsm Đỏ và Đen rêu
  {
    id: "prod-sg-ak-thethao-do-den",
    slug: "ao-khoac-gio-chay-bo-sieu-nhe-90gsm-do-den-reu",
    name: "Áo khoác Gió chạy bộ siêu nhẹ 90gsm Đỏ và Đen rêu",
    shortName: "Áo khoác chạy bộ 90gsm",
    categorySlug: "ao-khoac-gio",
    categoryName: "Áo khoác gió gấp gọn",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 419000,
    originalPrice: 479000,
    image: "img:apparel/sg-ak-do",
    gallery: ["img:apparel/sg-ak-do", "img:apparel/sg-ak-denreu"],
    colors: [
      {
        code: "do",
        name: "Đỏ thể thao",
        hex: "#b82e35",
        image: "img:apparel/sg-ak-do",
      },
      {
        code: "denreu",
        name: "Đen rêu",
        hex: "#2f332e",
        image: "img:apparel/sg-ak-denreu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK52",
      [
        {
          code: "do",
          name: "Đỏ thể thao",
          hex: "#b82e35",
          image: "img:apparel/sg-ak-do",
        },
        {
          code: "denreu",
          name: "Đen rêu",
          hex: "#2f332e",
          image: "img:apparel/sg-ak-denreu",
        },
      ],
      ALL_SIZES,
      419000,
      {
        do: {
          S: 12,
          M: 23,
          L: 25,
          XL: 13,
          "2XL": 7,
        },
        denreu: {
          S: 15,
          M: 27,
          L: 26,
          XL: 14,
          "2XL": 3,
        },
      }
    ),
    fabric: "100% Nylon Ripstop siêu mảnh 90gsm trượt nước nhẹ",
    gsm: 90,
    fit: "Athletic fit gọn gió, cổ bẻ khóa kéo toàn thân",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt tay hoặc giặt máy túi lưới nước lạnh, kéo khóa kín trước khi giặt.",
      "Không dùng chất tẩy hay nước xả vải, phơi gió tự khô nhanh.",
    ],
    highlights: [
      "Định lượng siêu nhẹ chỉ 90gsm nặng khoảng 185 gram, gấp gọn bằng nắm tay.",
      "Phom Athletic gọn vai hạn chế phồng gió khi chạy bộ hoặc đạp xe tốc độ.",
    ],
    description:
      "Áo khoác gió chạy bộ siêu nhẹ 90gsm của Kho Basic Sài Gòn là lớp bảo vệ tối giản dành cho người chạy sáng sớm, leo núi nhẹ và đạp xe đường trường. Vải 100% Nylon Ripstop siêu mảnh 90gsm giúp tổng trọng lượng áo chỉ khoảng 185 gram, cản gió hiệu quả mà vẫn thoát hơi ẩm tốt ở vùng nách và lưng. Phom Athletic ôm gọn vừa vặn không gây phồng cản gió, khóa kéo toàn thân trơn nhẹ dễ đóng mở bằng một tay trong lúc di chuyển. Hai phiên bản màu đỏ thể thao nổi bật và đen rêu trầm dễ phối cùng mọi trang phục tập luyện. Kéo khóa kín, giặt nước lạnh không dùng nước xả và phơi nơi thoáng gió. Sản phẩm hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "athletic",
    occasion: ["the-thao", "du-lich"],
    sport: ["chay-bo", "dap-xe", "di-bo"],
    fabricFeatures: ["truot-nuoc", "nhanh-kho", "thoang-khi"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-sg-sr-5inch-den-xam", "prod-sg-df-cam-do-trang"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 69,
        measurements: "Ngực 96 · Eo 79 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo 90gsm siêu mảnh có dễ bị rách khi va quệt cành cây không?",
        answer:
          "Cấu trúc dệt ô vuông Ripstop khóa sợi đan chéo giúp tăng khả năng chống rách lan so với vải nylon trơn cùng trọng lượng.",
      },
    ],
    wishlistCount: 168,
    salesRank: 52,
    createdAt: "2026-12-01T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 53. Áo thun Oversize 260gsm Vai xuôi Đen tuyền và Đen than
  {
    id: "prod-sg-os-den-denthan",
    slug: "ao-thun-oversize-260gsm-sai-gon-den-tuyen-den-than",
    name: "Áo thun Oversize 260gsm Vai xuôi Đen tuyền và Đen than",
    shortName: "Áo Oversize 260gsm Đen tuyền",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 239000,
    originalPrice: 279000,
    image: "img:apparel/sg-os-den",
    gallery: ["img:apparel/sg-os-den", "img:apparel/sg-os-denthan-nu"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1c1f23",
        image: "img:apparel/sg-os-den",
      },
      {
        code: "denthan",
        name: "Đen than",
        hex: "#2f3439",
        image: "img:apparel/sg-os-denthan-nu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-OS53",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1c1f23",
          image: "img:apparel/sg-os-den",
        },
        {
          code: "denthan",
          name: "Đen than",
          hex: "#2f3439",
          image: "img:apparel/sg-os-denthan-nu",
        },
      ],
      ALL_SIZES,
      239000,
      {
        den: {
          S: 18,
          M: 36,
          L: 38,
          XL: 21,
          "2XL": 6,
        },
        denthan: {
          S: 15,
          M: 28,
          L: 25,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize vai xuôi rộng thoáng phong cách đường phố",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy vòng quay thấp dưới 30 độ C để giữ sắc đen sâu.",
      "Phơi ngang thân áo nơi râm mát, không sấy khô nhiệt cao.",
    ],
    highlights: [
      "Vải 100% cotton sợi se đôi 260gsm đứng phom vai xuôi sắc nét, thoáng da mùa nóng.",
      "Bo cổ tròn bản 2,5 cm dày dặn không bai giãn khi mặc thường xuyên.",
    ],
    description:
      "Áo thun Oversize 260gsm sắc đen tuyền và đen than của Kho Basic Sài Gòn mang phong cách tối giản đường phố, dễ mặc hằng ngày cho cả nam và nữ. Nền vải 100% cotton sợi se đôi định lượng 260gsm cho cảm giác dày dặn, tạo khoảng rủ đứng phom thoáng cách khỏi da để gió lưu thông tự nhiên dưới nắng miền Nam. Thiết kế vai xuôi rộng, tay áo dài gần khuỷu tay giúp che khuyết điểm gọn gàng, cổ tròn bản 2,5 cm dệt gân dày giữ tổng thể chỉn chu. Phối nhanh cùng quần short kaki 7 inch, quần jean ống rộng hoặc quần jogger đều hài hòa. Lộn trái khi giặt nước mát dưới 30 độ C, không tẩy clo và phơi ngang nơi râm thoáng. Hỗ trợ đổi trả miễn phí 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-daily", "prod-at-oversize"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu đen tuyền và đen than khác nhau thế nào?",
        answer:
          "Đen tuyền có sắc đen sâu sắc nét, còn đen than mang tông than chì trầm hơi sáng hơn một bậc tạo cảm giác bụi nhẹ.",
      },
    ],
    wishlistCount: 267,
    salesRank: 53,
    createdAt: "2026-12-02T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 54. Áo thun Oversize 260gsm Vai xuôi Trắng tinh và Trắng ngà
  {
    id: "prod-sg-os-trang-trangnga",
    slug: "ao-thun-oversize-260gsm-sai-gon-trang-tinh-trang-nga",
    name: "Áo thun Oversize 260gsm Vai xuôi Trắng tinh và Trắng ngà",
    shortName: "Áo Oversize 260gsm Trắng",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-sai-gon",
    gender: "unisex",
    price: 239000,
    image: "img:apparel/sg-os-trang",
    gallery: ["img:apparel/sg-os-trang", "img:apparel/sg-os-trangnga"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f6f7f8",
        image: "img:apparel/sg-os-trang",
      },
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#efede7",
        image: "img:apparel/sg-os-trangnga",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-OS54",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f6f7f8",
          image: "img:apparel/sg-os-trang",
        },
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#efede7",
          image: "img:apparel/sg-os-trangnga",
        },
      ],
      ALL_SIZES,
      239000,
      {
        trang: {
          S: 20,
          M: 35,
          L: 37,
          XL: 19,
          "2XL": 7,
        },
        trangnga: {
          S: 14,
          M: 26,
          L: 29,
          XL: 15,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Oversize vai xuôi rộng rãi",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt riêng đồ trắng ở chế độ nhẹ dưới 30 độ C, không dùng chất tẩy clo.",
      "Phơi ngang thân áo nơi thoáng gió để giữ vai áo phẳng.",
    ],
    highlights: [
      "Định lượng 260gsm dày dặn giúp màu trắng hoàn toàn kín đáo dưới nắng gắt.",
      "Form oversize unisex dễ phối với quần short 7 inch, quần jean hoặc layer dưới áo khoác gió.",
    ],
    description:
      "Áo thun Oversize 260gsm hai sắc trắng tinh và trắng ngà từ Kho Basic Sài Gòn là lựa chọn cơ bản bền bỉ cho khí hậu nắng nóng quanh năm. Chất vải 100% cotton sợi se đôi định lượng 260gsm đảm bảo độ dày kín đáo, thấm hút mồ hôi tự nhiên và giữ dáng đứng thẳng khi mặc độc lập mà không cần ủi kỹ mỗi sáng. Bo cổ bản 2,5 cm dệt chắc hạn chế giãn mép cổ, đường may vai xuôi hạ 3 cm tạo phom rộng rãi nhưng gọn gàng. Thích hợp cho cả nam và nữ mặc đi học, dạo phố, đi cà phê hay du lịch. Giặt riêng đồ trắng dưới 30 độ C, tránh thuốc tẩy clo và không sấy nhiệt trên 60 độ C. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "oversize",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-daily", "prod-sg-os-den-denthan"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Nên chọn đúng kích cỡ hay lùi một kích cỡ khi mặc dáng oversize?",
        answer:
          "Nếu thích phom rộng thoải mái đúng chuẩn đường phố hãy giữ đúng kích cỡ theo bảng cân nặng; thích gọn vai hơn có thể lùi một kích cỡ.",
      },
    ],
    wishlistCount: 243,
    salesRank: 54,
    createdAt: "2026-12-03T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 55. Quần Short Daily Cotton Twill 7 inch Be cát và Xám nhạt
  {
    id: "prod-sg-sd-becat-xam",
    slug: "quan-short-daily-cotton-twill-7-inch-be-cat-xam-nhat",
    name: "Quần Short Daily Cotton Twill 7 inch Be cát và Xám nhạt",
    shortName: "Quần Short Daily Be Xám",
    categorySlug: "short-daily",
    categoryName: "Short Daily 7 inch",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 259000,
    originalPrice: 299000,
    image: "img:apparel/sg-sd-becat-1",
    gallery: [
      "img:apparel/sg-sd-becat-1",
      "img:apparel/sg-sd-becat-2",
      "img:apparel/sg-sd-xamnhat",
    ],
    colors: [
      {
        code: "becat",
        name: "Be cát",
        hex: "#d6cab4",
        image: "img:apparel/sg-sd-becat-1",
      },
      {
        code: "xamnhat",
        name: "Xám nhạt",
        hex: "#b7bfc4",
        image: "img:apparel/sg-sd-xamnhat",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SD55",
      [
        {
          code: "becat",
          name: "Be cát",
          hex: "#d6cab4",
          image: "img:apparel/sg-sd-becat-1",
        },
        {
          code: "xamnhat",
          name: "Xám nhạt",
          hex: "#b7bfc4",
          image: "img:apparel/sg-sd-xamnhat",
        },
      ],
      ALL_SIZES,
      259000,
      {
        becat: {
          S: 16,
          M: 31,
          L: 34,
          XL: 18,
          "2XL": 7,
        },
        xamnhat: {
          S: 12,
          M: 25,
          L: 28,
          XL: 14,
          "2XL": 3,
        },
      }
    ),
    fabric: "97% Cotton Twill chải kỹ, 3% Elastane co giãn nhẹ",
    gsm: 235,
    fit: "Ống đứng 7 inch trên gối gọn đùi",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt máy nước mát dưới 30 độ C, lộn trái và kéo kín khóa trước khi giặt.",
      "Phơi kẹp cạp quần để ống quần rủ thẳng tự nhiên, hạn chế cần là ủi.",
    ],
    highlights: [
      "Lòng túi sâu 19 cm có đường chặn góc giúp giữ điện thoại không rơi khi ngồi xe máy.",
      "Cạp chun sau lưng phối dây rút ẩn bên trong gọn gàng khi thả áo hoặc sơ vin.",
    ],
    description:
      "Quần short Daily Cotton Twill 7 inch hai tông sáng be cát và xám nhạt của Kho Basic Sài Gòn mang phom ống đứng trên gối gọn gàng, phù hợp dạo phố, đi cà phê hoặc du lịch cuối tuần. Nền vải 97% cotton twill chải kỹ pha 3% elastane ở định lượng 235gsm tạo độ đanh chắc đứng ống nhưng vẫn co giãn thoải mái khi ngồi lâu hay di chuyển. Hai túi hông sâu 19 cm may lót vải cotton dày hạn chế lồi cấn, đi kèm một túi sau cài cúc an toàn cho ví nhỏ. Cạp quần tích hợp dây rút ẩn mặt trong giúp điều chỉnh độ ôm eo linh hoạt mà không cần thắt lưng. Giặt nước mát dưới 30 độ C, phơi kẹp cạp nơi râm mát và tránh thuốc tẩy clo. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "cotton-twill",
    materialLabel: MATERIAL_LABELS["cotton-twill"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "it-nhan", "thoang-khi"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-at-oversize", "prod-sg-os-trang-trangnga"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 72,
        measurements: "Eo 80 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần short màu be cát có bị mỏng lộ đường lót túi không?",
        answer:
          "Vải cotton twill 235gsm dày dặn kết hợp vải lót túi cùng tông be nên rất gọn mắt và không lộ túi khi mặc.",
      },
    ],
    wishlistCount: 231,
    salesRank: 55,
    createdAt: "2026-12-04T09:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 56. Quần Short Daily Cotton Twill 7 inch Xanh rêu và Đen tuyền
  {
    id: "prod-sg-sd-reu-den",
    slug: "quan-short-daily-cotton-twill-7-inch-xanh-reu-den-tuyen",
    name: "Quần Short Daily Cotton Twill 7 inch Xanh rêu và Đen tuyền",
    shortName: "Quần Short Daily Rêu Đen",
    categorySlug: "short-daily",
    categoryName: "Short Daily 7 inch",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 259000,
    image: "img:apparel/sg-sd-xanhreu",
    gallery: ["img:apparel/sg-sd-xanhreu", "img:apparel/sg-sd-den"],
    colors: [
      {
        code: "xanhreu",
        name: "Xanh rêu",
        hex: "#6a7459",
        image: "img:apparel/sg-sd-xanhreu",
      },
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1f2327",
        image: "img:apparel/sg-sd-den",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SD56",
      [
        {
          code: "xanhreu",
          name: "Xanh rêu",
          hex: "#6a7459",
          image: "img:apparel/sg-sd-xanhreu",
        },
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1f2327",
          image: "img:apparel/sg-sd-den",
        },
      ],
      ALL_SIZES,
      259000,
      {
        xanhreu: {
          S: 14,
          M: 28,
          L: 31,
          XL: 17,
          "2XL": 4,
        },
        den: {
          S: 18,
          M: 35,
          L: 37,
          XL: 20,
          "2XL": 0,
        },
      }
    ),
    fabric: "97% Cotton Twill chải kỹ, 3% Elastane",
    gsm: 235,
    fit: "Ống đứng 7 inch gọn gàng, cạp chun sau",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Lộn trái trước khi giặt nước mát dưới 30 độ C để giữ bền sắc xanh rêu và đen tuyền.",
      "Không tẩy clo và phơi trong bóng râm thoáng gió.",
    ],
    highlights: [
      "Hai tông màu trầm xanh rêu và đen tuyền ít bám bẩn, dễ phối với áo thun trắng, kem hoặc đen.",
      "Xử lý giặt mềm enzyme giúp vải kaki twill dịu da ngay từ lần mặc đầu.",
    ],
    description:
      "Phiên bản màu trầm xanh rêu và đen tuyền thuộc dòng quần short Daily Cotton Twill 7 inch của Kho Basic Sài Gòn dành cho người thích trang phục gọn gàng, sạch sẽ và ít bám bẩn khi di chuyển hằng ngày. Vải 97% cotton twill chải kỹ kết hợp 3% elastane ở định lượng 235gsm mang lại bề mặt chéo mịn, thấm hút mồ hôi và bền phom sau hàng chục lần giặt máy. Chiều dài ống 7 inch kết thúc trên gối khoảng 3 cm giúp dáng chân cân đối, hai túi hông sâu 19 cm kèm túi sau cài nút đựng gọn điện thoại và ví. Lộn trái khi giặt máy nước mát dưới 30 độ C, không dùng chất tẩy mạnh và phơi kẹp cạp nơi râm mát. Áp dụng đổi trả miễn phí 7 ngày và giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "cotton-twill",
    materialLabel: MATERIAL_LABELS["cotton-twill"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-sg-os-trang-trangnga", "prod-sg-os-den-denthan"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần short kaki 235gsm mặc đi du lịch biển có nhanh khô không?",
        answer:
          "Vải cotton twill thấm hút tốt cho ngày nắng; nếu cần khô nhanh dưới một giờ sau khi ướt nên chọn dòng short chạy bộ polyamide 118gsm.",
      },
    ],
    wishlistCount: 192,
    salesRank: 56,
    createdAt: "2026-12-05T09:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 57. Quần Short Tập gym và Chạy bộ 7 inch Co giãn 4 chiều Đen tuyền
  {
    id: "prod-sg-sr-gym-den",
    slug: "quan-short-tap-gym-chay-bo-7-inch-co-gian-den-tuyen",
    name: "Quần Short Tập gym và Chạy bộ 7 inch Co giãn 4 chiều Đen tuyền",
    shortName: "Quần Short Tập gym 7 inch Đen",
    categorySlug: "short-chay-bo",
    categoryName: "Short chạy bộ 5 inch",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 239000,
    image: "img:apparel/sg-sr-gym-1",
    gallery: ["img:apparel/sg-sr-gym-1", "img:apparel/sg-sr-gym-2", "img:apparel/sg-sr-gym-3"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1b1f23",
        image: "img:apparel/sg-sr-gym-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-SR57",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1b1f23",
          image: "img:apparel/sg-sr-gym-1",
        },
      ],
      ALL_SIZES,
      239000,
      {
        den: {
          S: 18,
          M: 36,
          L: 40,
          XL: 24,
          "2XL": 7,
        },
      }
    ),
    fabric: "88% Polyamide co giãn 4 chiều, 12% Elastane",
    gsm: 135,
    fit: "Athletic fit dài 7 inch ngang trên gối",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Giặt nước lạnh, kéo kín hai khóa túi trước khi cho vào máy giặt.",
      "Không dùng nước xả vải và không là ủi trực tiếp.",
    ],
    highlights: [
      "Chiều dài 7 inch kín đáo hơn bản 5 inch, thích hợp tập tạ, squat và chạy máy trong phòng gym.",
      "Hai túi hông khóa kéo chìm giữ chặt điện thoại và chìa khóa tủ đồ không rơi khi nằm đẩy tạ.",
    ],
    description:
      "Quần short tập gym và chạy bộ dài 7 inch màu đen tuyền của Kho Basic Sài Gòn thiết kế cho người tập tạ, tập chức năng và chạy bộ thích chiều dài gọn trên gối. Chất vải 88% polyamide kết hợp 12% elastane định lượng 135gsm co giãn bốn chiều mạnh mẽ theo các động tác squat sâu, lunge hoặc bật nhảy mà không căng kéo đũng quần. Đường may gia cố tam giác ở đáy đũng giúp tăng độ bền chịu lực, hai túi hông có khóa kéo chìm đảm bảo điện thoại và thẻ tập không trượt rơi khi nằm tập trên ghế. Bề mặt vải trượt ẩm, khô nhanh và không gây bết dính sau buổi tập cường độ cao. Giặt nước lạnh, tránh dùng nước xả vải và phơi gió râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "polyamide-active",
    materialLabel: MATERIAL_LABELS["polyamide-active"],
    fitType: "athletic",
    occasion: ["the-thao", "hang-ngay"],
    sport: ["gym", "chay-bo", "cau-long", "dap-xe"],
    fabricFeatures: ["co-gian-4-chieu", "nhanh-kho", "thoang-khi", "truot-nuoc"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-sg-df-singlet-nam", "prod-sg-df-xam-den"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 75,
        measurements: "Eo 81 · Mông 97 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần 7 inch tập gym có khác chất liệu với quần chạy bộ 5 inch không?",
        answer:
          "Quần tập gym dày hơn một chút ở mức 135gsm và pha 12% elastane để chịu kéo giãn tốt hơn khi squat và nâng tạ.",
      },
    ],
    wishlistCount: 248,
    salesRank: 57,
    createdAt: "2026-12-06T09:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 58. Áo khoác Gió Bomber Nylon nhẹ 130gsm Xám ghi, Nâu đồng và Kem
  {
    id: "prod-sg-ak-bomber-nhe",
    slug: "ao-khoac-gio-bomber-nylon-nhe-xam-ghi-nau-dong-kem",
    name: "Áo khoác Gió Bomber Nylon nhẹ 130gsm Xám ghi, Nâu đồng và Kem",
    shortName: "Áo khoác Bomber Nylon nhẹ",
    categorySlug: "ao-khoac-gio",
    categoryName: "Áo khoác gió gấp gọn",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 479000,
    originalPrice: 549000,
    image: "img:apparel/sg-ak-bomber-xamghi",
    gallery: [
      "img:apparel/sg-ak-bomber-xamghi",
      "img:apparel/sg-ak-bomber-naudong",
      "img:apparel/sg-ak-bomber-kem",
    ],
    colors: [
      {
        code: "xamghi",
        name: "Xám ghi",
        hex: "#a8aeb2",
        image: "img:apparel/sg-ak-bomber-xamghi",
      },
      {
        code: "naudong",
        name: "Nâu đồng",
        hex: "#9c6240",
        image: "img:apparel/sg-ak-bomber-naudong",
      },
      {
        code: "kem",
        name: "Kem sáng",
        hex: "#e8d2bc",
        image: "img:apparel/sg-ak-bomber-kem",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-AK58",
      [
        {
          code: "xamghi",
          name: "Xám ghi",
          hex: "#a8aeb2",
          image: "img:apparel/sg-ak-bomber-xamghi",
        },
        {
          code: "naudong",
          name: "Nâu đồng",
          hex: "#9c6240",
          image: "img:apparel/sg-ak-bomber-naudong",
        },
        {
          code: "kem",
          name: "Kem sáng",
          hex: "#e8d2bc",
          image: "img:apparel/sg-ak-bomber-kem",
        },
      ],
      ALL_SIZES,
      479000,
      {
        xamghi: {
          S: 10,
          M: 22,
          L: 25,
          XL: 13,
          "2XL": 4,
        },
        naudong: {
          S: 9,
          M: 18,
          L: 20,
          XL: 11,
          "2XL": 2,
        },
        kem: {
          S: 8,
          M: 16,
          L: 19,
          XL: 9,
          "2XL": 0,
        },
      }
    ),
    fabric: "100% Nylon dệt mật độ cao 130gsm trượt nước nhẹ, bo cổ gân co giãn",
    gsm: 130,
    fit: "Regular bomber gọn gàng dễ phối đồ phố",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Kéo khóa kín và cho vào túi giặt lưới khi giặt máy nước lạnh chế độ nhẹ.",
      "Không là trực tiếp nhiệt cao và không sấy nóng.",
    ],
    highlights: [
      "Kiểu dáng bomber cổ bo gân gọn gàng không mũ, mặc đi làm, chạy xe hay dạo phố đều lịch sự.",
      "Chất vải nylon nhẹ 130gsm chắn gió mát, trượt nước mưa phùn và hạn chế bám bụi đường.",
    ],
    description:
      "Áo khoác gió dáng bomber của Kho Basic Sài Gòn mang thiết kế gọn gàng không mũ với cổ, cửa tay và gấu áo dệt bo gân đàn hồi chắn gió hiệu quả. Lớp vải ngoài 100% nylon dệt khít định lượng 130gsm cho bề mặt mịn nhẹ, trượt nước mưa phùn và dễ lau sạch bụi bẩn khi chạy xe hằng ngày. Hai túi sườn có cúc bấm chìm đi kèm một túi trong ngực an toàn cho ví và điện thoại. Ba tông màu hiện đại xám ghi, nâu đồng và kem sáng dễ khoác ngoài áo thun cơ bản hoặc áo polo để hoàn thiện trang phục đi làm lẫn cuối tuần. Kéo khóa kín, giặt máy túi lưới nước lạnh và phơi râm thoáng gió. Áp dụng đổi trả miễn phí 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "nylon-ripstop",
    materialLabel: MATERIAL_LABELS["nylon-ripstop"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich", "cong-so"],
    sport: ["di-bo", "dap-xe"],
    fabricFeatures: ["truot-nuoc", "it-nhan", "nhanh-kho", "giu-form"],
    pattern: "tron",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-sg-sd-becat-xam", "prod-sg-os-den-denthan"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 80 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo khoác bomber nylon 130gsm có lớp bông dày bên trong không?",
        answer:
          "Áo là dòng bomber gió 2 lớp mỏng nhẹ có lót vải thoáng, không chần bông nên mặc thoải mái quanh năm ở miền Nam.",
      },
    ],
    wishlistCount: 239,
    salesRank: 58,
    createdAt: "2026-12-07T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 59. Áo thun Heavyweight 260gsm Street Basic Đen và Than chì
  {
    id: "prod-sg-os-street-basic",
    slug: "ao-thun-heavyweight-260gsm-street-basic-den-than-chi",
    name: "Áo thun Heavyweight 260gsm Street Basic Đen và Than chì",
    shortName: "Áo Street Basic 260gsm",
    categorySlug: "oversize-260gsm",
    categoryName: "Oversize 260gsm",
    shopId: "shop-sai-gon",
    gender: "nam",
    price: 229000,
    image: "img:apparel/sg-os-street-den",
    gallery: ["img:apparel/sg-os-street-den", "img:apparel/sg-os-street-thanchi"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1b1f23",
        image: "img:apparel/sg-os-street-den",
      },
      {
        code: "thanchi",
        name: "Than chì",
        hex: "#3d4246",
        image: "img:apparel/sg-os-street-thanchi",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "SG-OS59",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1b1f23",
          image: "img:apparel/sg-os-street-den",
        },
        {
          code: "thanchi",
          name: "Than chì",
          hex: "#3d4246",
          image: "img:apparel/sg-os-street-thanchi",
        },
      ],
      ALL_SIZES,
      229000,
      {
        den: {
          S: 17,
          M: 33,
          L: 36,
          XL: 20,
          "2XL": 5,
        },
        thanchi: {
          S: 13,
          M: 24,
          L: 26,
          XL: 14,
          "2XL": 3,
        },
      }
    ),
    fabric: "100% Cotton sợi se đôi Heavyweight",
    gsm: 260,
    fit: "Relaxed street basic gọn gàng hơn oversize",
    origin: "TP. Hồ Chí Minh, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy nước mát dưới 30 độ C, tránh thuốc tẩy clo.",
      "Phơi ngang thân áo nơi thoáng mát, không sấy nhiệt cao.",
    ],
    highlights: [
      "Phom Relaxed đứng dáng dày dặn 260gsm nhưng gọn vai hơn dáng oversize rộng thùng.",
      "Đường may hai kim gia cố gấu áo và tay áo chịu giặt máy thường xuyên.",
    ],
    description:
      "Áo thun Heavyweight 260gsm dòng Street Basic của Kho Basic Sài Gòn đáp ứng nhu cầu của người thích chất vải cotton dày 260gsm đứng phom nhưng muốn bờ vai gọn gàng hơn dáng oversize rộng. Vải dệt từ 100% sợi bông se đôi hai chập, thấm hút mồ hôi tự nhiên, không mỏng lộ và giữ dáng phẳng phiu suốt ngày dài hoạt động ngoài trời. Cổ áo bo bản 2,4 cm ôm đều chân cổ, hai tông tối dễ mặc đen tuyền và than chì kết hợp ăn ý cùng quần short Daily 7 inch hoặc quần jean ống đứng. Giặt nước mát dưới 30 độ C, lộn trái khi phơi trong bóng râm và tránh sấy nhiệt trên 60 độ C. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành TP.HCM.",
    sizeChart: TOP_SIZE_CHART,
    material: "cotton-heavy",
    materialLabel: MATERIAL_LABELS["cotton-heavy"],
    fitType: "relaxed",
    occasion: ["hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-sg-sd-becat-xam", "prod-sg-sd-reu-den"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho TP.HCM",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 73,
        measurements: "Ngực 98 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Mẫu Street Basic 260gsm khác gì mẫu Oversize 260gsm?",
        answer:
          "Cả hai dùng chung chất vải cotton 260gsm, nhưng Street Basic cắt vai gọn hơn khoảng 2 cm theo phom Relaxed để mặc gọn gàng hơn.",
      },
    ],
    wishlistCount: 185,
    salesRank: 59,
    createdAt: "2026-12-08T09:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 60. Áo Polo Pique Cotton 215gsm Công sở Đen tuyền
  {
    id: "prod-dn-pl-den",
    slug: "ao-polo-pique-cotton-215gsm-cong-so-den-tuyen",
    name: "Áo Polo Pique Cotton 215gsm Công sở Đen tuyền",
    shortName: "Áo Polo Pique Đen tuyền",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 299000,
    originalPrice: 349000,
    image: "img:apparel/dn-polo-den-1",
    gallery: ["img:apparel/dn-polo-den-1", "img:apparel/dn-polo-den-2"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1c2024",
        image: "img:apparel/dn-polo-den-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL60",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1c2024",
          image: "img:apparel/dn-polo-den-1",
        },
      ],
      ALL_SIZES,
      299000,
      {
        den: {
          S: 15,
          M: 32,
          L: 38,
          XL: 21,
          "2XL": 5,
        },
      }
    ),
    fabric: "62% Cotton chải kỹ, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit công sở gọn vai",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cài cúc nẹp cổ và lộn trái trước khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi trên móc vai bản rộng nơi râm thoáng để giữ cổ dệt đứng phom.",
    ],
    highlights: [
      "Cấu trúc dệt mắt chim pique tạo hàng ngàn rãnh nhỏ thoát nhiệt cả ngày làm việc.",
      "Cổ và bo tay dệt rib 1:1 chống quăn mép, nhuộm hoạt tính giữ sắc đen sâu.",
    ],
    description:
      "Áo polo công sở màu đen tuyền của Sợi Tự Nhiên Đà Nẵng kết hợp vẻ lịch sự gọn gàng của áo sơ mi cùng sự thoáng nhẹ của sợi cotton chải kỹ. Thành phần gồm 62% cotton chải kỹ, 35% sợi thoáng khí giảm nhăn và 3% spandex ở định lượng 215gsm dệt mắt chim pique, giúp hạn chế bám mồ hôi và giữ mặt vải phẳng khi ngồi văn phòng 8 tiếng. Cổ áo dệt rib 1:1 hai lớp kết hợp nẹp hai cúc mờ đồng màu hạn chế quăn mép sau nhiều lần giặt máy. Phom Regular vừa vặn bờ vai, chiều dài thân từ 67 đến 75 cm đẹp cả khi thả ngoài lẫn sơ vin với quần tây hoặc quần short linen. Cài cúc áo trước khi giặt nước mát dưới 30 độ C, không tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-dolot-brief"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Cổ áo polo màu đen có bị bạc nhanh ở nếp gập không?",
        answer:
          "Sợi cổ dệt rib được nhuộm đồng lô với thân áo bằng thuốc nhuộm hoạt tính, hạn chế bạc màu khi giặt nước mát và phơi mặt trái.",
      },
    ],
    wishlistCount: 274,
    salesRank: 60,
    createdAt: "2026-11-19T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 61. Áo Polo Pique Cotton 215gsm Công sở Xanh than
  {
    id: "prod-dn-pl-xanhthan",
    slug: "ao-polo-pique-cotton-215gsm-cong-so-xanh-than",
    name: "Áo Polo Pique Cotton 215gsm Công sở Xanh than",
    shortName: "Áo Polo Pique Xanh than",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 299000,
    image: "img:apparel/dn-polo-xanhthan-1",
    gallery: [
      "img:apparel/dn-polo-xanhthan-1",
      "img:apparel/dn-polo-xanhthan-2",
      "img:apparel/dn-polo-xanhthan-3",
    ],
    colors: [
      {
        code: "xanhthan",
        name: "Xanh than",
        hex: "#1d2c42",
        image: "img:apparel/dn-polo-xanhthan-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL61",
      [
        {
          code: "xanhthan",
          name: "Xanh than",
          hex: "#1d2c42",
          image: "img:apparel/dn-polo-xanhthan-1",
        },
      ],
      ALL_SIZES,
      299000,
      {
        xanhthan: {
          S: 14,
          M: 30,
          L: 35,
          XL: 19,
          "2XL": 4,
        },
      }
    ),
    fabric: "62% Cotton chải kỹ, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit công sở lịch sự",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cài cúc trước khi giặt máy chế độ nhẹ dưới 30 độ C, lộn trái khi phơi.",
      "Là hơi ở nhiệt độ dưới 150 độ C để giữ nẹp cổ thẳng nét.",
    ],
    highlights: [
      "Tông xanh than cổ điển dễ phối nhất với quần kaki be, quần tây xám hoặc short linen.",
      "Xẻ tà hai bên hông lót băng cotton mềm không cấn khi sơ vin.",
    ],
    description:
      "Áo polo mắt chim pique màu xanh than từ Sợi Tự Nhiên Đà Nẵng là lựa chọn linh hoạt cho ngày làm việc gặp đối tác, đi công tác lẫn dạo phố cuối tuần. Vải dệt từ 62% cotton chải kỹ, 35% sợi thoáng khí chống nhăn và 3% spandex ở định lượng 215gsm cho bề mặt xốp nhẹ, lưu thông không khí tốt dưới thời tiết miền Trung. Thiết kế hai nút đồng màu tối giản, cổ áo dệt rib 1:1 giữ nếp thẳng và bo tay ôm gọn bắp tay không gây chật. Hai đường xẻ tà bên hông gia cố băng dệt cotton mềm giúp cử động ngồi đứng thoải mái. Khuyến nghị cài cúc khi giặt máy dưới 30 độ C, không dùng chất tẩy clo và phơi râm. Sản phẩm hỗ trợ đổi trả miễn phí 7 ngày cùng giao nhanh 3 giờ nội thành Đà Nẵng.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-polo-kem"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 73,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo polo xanh than phối quần màu gì đẹp nhất?",
        answer:
          "Xanh than rất hợp quần kaki màu be cát, quần tây xám nhạt hoặc quần short linen trắng ngà.",
      },
    ],
    wishlistCount: 251,
    salesRank: 61,
    createdAt: "2026-11-20T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 62. Áo Polo Pique Cotton 215gsm Xám chì, Xám đá và Xám xanh
  {
    id: "prod-dn-pl-xam-bo3",
    slug: "ao-polo-pique-cotton-215gsm-xam-chi-xam-da-xam-xanh",
    name: "Áo Polo Pique Cotton 215gsm Xám chì, Xám đá và Xám xanh",
    shortName: "Áo Polo Pique Tông xám",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 299000,
    image: "img:apparel/dn-polo-xamchi",
    gallery: [
      "img:apparel/dn-polo-xamchi",
      "img:apparel/dn-polo-xamda",
      "img:apparel/dn-polo-xamxanh",
    ],
    colors: [
      {
        code: "xamchi",
        name: "Xám chì",
        hex: "#50565c",
        image: "img:apparel/dn-polo-xamchi",
      },
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#8e969d",
        image: "img:apparel/dn-polo-xamda",
      },
      {
        code: "xamxanh",
        name: "Xám xanh",
        hex: "#6e7d87",
        image: "img:apparel/dn-polo-xamxanh",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL62",
      [
        {
          code: "xamchi",
          name: "Xám chì",
          hex: "#50565c",
          image: "img:apparel/dn-polo-xamchi",
        },
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#8e969d",
          image: "img:apparel/dn-polo-xamda",
        },
        {
          code: "xamxanh",
          name: "Xám xanh",
          hex: "#6e7d87",
          image: "img:apparel/dn-polo-xamxanh",
        },
      ],
      ALL_SIZES,
      299000,
      {
        xamchi: {
          S: 13,
          M: 26,
          L: 29,
          XL: 15,
          "2XL": 4,
        },
        xamda: {
          S: 11,
          M: 23,
          L: 25,
          XL: 12,
          "2XL": 0,
        },
        xamxanh: {
          S: 10,
          M: 21,
          L: 24,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "62% Cotton chải kỹ melange, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit công sở hiện đại",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước mát dưới 30 độ C, cài cúc nẹp cổ trước khi cho vào máy.",
      "Phơi trên móc vai bản rộng, hạn chế vắt xoắn mạnh.",
    ],
    highlights: [
      "Ba sắc xám melange thanh lịch từ đậm đến nhạt, ít lộ nếp nhăn khi di chuyển nhiều.",
      "Bề mặt dệt mắt chim pique thoáng khí kèm xử lý giặt mềm enzyme êm da.",
    ],
    description:
      "Bộ sưu tập sắc xám công sở gồm xám chì, xám đá và xám xanh trên nền áo polo Pique 215gsm của Sợi Tự Nhiên Đà Nẵng. Sợi cotton chải kỹ 62% xe vân melange kết hợp 35% sợi thoáng khí và 3% spandex giúp bề mặt vải có chiều sâu tự nhiên, hạn chế nhăn nhàu khi đi công tác và thoáng mát suốt 8 giờ làm việc. Cổ dệt rib 1:1 chống quăn mép đi cùng nẹp cúc may cân đối tạo diện mạo gọn gàng mà không cần ủi cầu kỳ mỗi sáng. Phom Regular vừa vặn vóc dáng nam giới Việt Nam, dễ kết hợp cùng quần tây đen, xanh than hoặc quần kaki màu đất. Giặt nước mát dưới 30 độ C, không dùng thuốc tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "det-lo",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-polo-kem", "prod-short-linen"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Vải pique melange màu xám có che vết mồ hôi tốt không?",
        answer:
          "Bề mặt dệt lỗ tổ ong tạo độ thoáng và vân sợi melange giúp giảm rõ rệt vết thấm so với áo cotton trơn sáng màu.",
      },
    ],
    wishlistCount: 196,
    salesRank: 62,
    createdAt: "2026-11-21T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 63. Áo Polo Pique Cotton 220gsm Phối cổ Xám xanh than và Xanh lá
  {
    id: "prod-dn-pl-phoi-vien",
    slug: "ao-polo-pique-cotton-220gsm-phoi-co-xam-xanh-la",
    name: "Áo Polo Pique Cotton 220gsm Phối cổ Xám xanh than và Xanh lá",
    shortName: "Áo Polo Pique Phối cổ",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 319000,
    originalPrice: 369000,
    image: "img:apparel/dn-polo-phoinavy",
    gallery: ["img:apparel/dn-polo-phoinavy", "img:apparel/dn-polo-xanhla-soc"],
    colors: [
      {
        code: "xamnavy",
        name: "Xám phối cổ xanh than",
        hex: "#747c83",
        image: "img:apparel/dn-polo-phoinavy",
      },
      {
        code: "xanhlanavy",
        name: "Xanh lá sọc nhỏ phối cổ",
        hex: "#285948",
        image: "img:apparel/dn-polo-xanhla-soc",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL63",
      [
        {
          code: "xamnavy",
          name: "Xám phối cổ xanh than",
          hex: "#747c83",
          image: "img:apparel/dn-polo-phoinavy",
        },
        {
          code: "xanhlanavy",
          name: "Xanh lá sọc nhỏ phối cổ",
          hex: "#285948",
          image: "img:apparel/dn-polo-xanhla-soc",
        },
      ],
      ALL_SIZES,
      319000,
      {
        xamnavy: {
          S: 12,
          M: 25,
          L: 28,
          XL: 15,
          "2XL": 3,
        },
        xanhlanavy: {
          S: 10,
          M: 21,
          L: 23,
          XL: 11,
          "2XL": 2,
        },
      }
    ),
    fabric: "65% Cotton chải kỹ, 32% Polyester thoáng khí, 3% Spandex",
    gsm: 220,
    fit: "Regular fit nhấn cổ và bo tay tương phản",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt máy nhẹ dưới 30 độ C, cài kín cúc trước khi giặt để bảo vệ cổ phối màu.",
      "Không tẩy clo và phơi trên móc bản rộng nơi thoáng gió.",
    ],
    highlights: [
      "Cổ và bo tay phối tông xanh than đậm tạo điểm nhấn trẻ trung, sạch cổ áo hơn khi mặc lâu.",
      "Định lượng 220gsm dày dặn đứng phom, thấm hút tốt cho cả ngày di chuyển.",
    ],
    description:
      "Áo polo Pique phối cổ tương phản của Sợi Tự Nhiên Đà Nẵng mang đến nét trẻ trung lịch lãm với hai phiên bản xám phối cổ xanh than và xanh lá sọc mảnh phối cổ xanh than. Nền vải 65% cotton chải kỹ, 32% sợi thoáng khí và 3% spandex định lượng 220gsm dệt mắt chim giúp thân áo đứng dáng, ít nhăn và mát nhẹ dưới khí hậu nắng ẩm. Phần cổ áo và bo cửa tay màu tối giúp giữ sạch cổ tốt hơn, đồng thời tạo điểm nhấn tinh tế khi phối với quần kaki sáng màu hoặc quần short linen cuối tuần. Đường may nẹp cổ và vai đều mũi, xử lý hấp hơi giữ phẳng trước khi xuất xưởng. Giặt nước mát dưới 30 độ C, cài cúc trước khi giặt và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "phoi-mau",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-dn-sl-nam-vangcat"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 178,
        weightKg: 74,
        measurements: "Ngực 98 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Cổ áo màu xanh than có bị lem sang thân xám khi giặt không?",
        answer:
          "Sợi cổ dệt rib được cố định màu bằng công nghệ nhuộm hoạt tính nên không lem màu khi giặt nước lạnh dưới 30 độ C.",
      },
    ],
    wishlistCount: 224,
    salesRank: 63,
    createdAt: "2026-11-22T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 64. Áo Polo Pique Sợi tre pha Cotton 210gsm Xanh rêu và Nâu cà phê
  {
    id: "prod-dn-pl-reu-nau",
    slug: "ao-polo-pique-soi-tre-210gsm-xanh-reu-nau-ca-phe",
    name: "Áo Polo Pique Sợi tre pha Cotton 210gsm Xanh rêu và Nâu cà phê",
    shortName: "Áo Polo Sợi tre Rêu Nâu",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 329000,
    image: "img:apparel/dn-polo-xanhreu",
    gallery: ["img:apparel/dn-polo-xanhreu", "img:apparel/dn-polo-naucaphe"],
    colors: [
      {
        code: "xanhreu",
        name: "Xanh rêu trầm",
        hex: "#505948",
        image: "img:apparel/dn-polo-xanhreu",
      },
      {
        code: "naucaphe",
        name: "Nâu cà phê",
        hex: "#382824",
        image: "img:apparel/dn-polo-naucaphe",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL64",
      [
        {
          code: "xanhreu",
          name: "Xanh rêu trầm",
          hex: "#505948",
          image: "img:apparel/dn-polo-xanhreu",
        },
        {
          code: "naucaphe",
          name: "Nâu cà phê",
          hex: "#382824",
          image: "img:apparel/dn-polo-naucaphe",
        },
      ],
      ALL_SIZES,
      329000,
      {
        xanhreu: {
          S: 11,
          M: 24,
          L: 27,
          XL: 14,
          "2XL": 3,
        },
        naucaphe: {
          S: 9,
          M: 19,
          L: 22,
          XL: 11,
          "2XL": 2,
        },
      }
    ),
    fabric: "50% Sợi tre tự nhiên (Bamboo), 46% Cotton chải kỹ, 4% Spandex",
    gsm: 210,
    fit: "Regular fit mềm rủ công sở",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy nước mát dưới 30 độ C để bảo vệ sợi tre mềm.",
      "Phơi ngang trên móc vai bản rộng, không vắt xoắn mạnh.",
    ],
    highlights: [
      "Pha 50% sợi tre Bamboo tự nhiên hạn chế mùi cơ thể và tạo cảm giác mát lạnh khi chạm da.",
      "Hai sắc thiên nhiên xanh rêu trầm và nâu cà phê lịch lãm cho công sở và gặp gỡ đối tác.",
    ],
    description:
      "Áo polo Pique sợi tre pha cotton của Sợi Tự Nhiên Đà Nẵng mang đến trải nghiệm chạm mát tự nhiên cho những ngày nắng nóng oi ả. Thành phần gồm 50% sợi tre Bamboo, 46% cotton chải kỹ và 4% spandex ở định lượng 210gsm giúp vải có độ bóng mờ tinh tế, hút ẩm nhanh, hạn chế mùi mồ hôi và ít nhăn khi mặc suốt ngày dài. Kết cấu dệt mắt chim mịn kết hợp cổ rib 1:1 giữ phom gọn gàng, hai tông màu đất trầm xanh rêu và nâu cà phê phối ăn ý với quần kaki kem, quần tây be hoặc quần short linen. Khuyến nghị dùng túi giặt lưới ở chế độ giặt nhẹ dưới 30 độ C, không dùng chất tẩy mạnh và phơi râm. Áp dụng đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["khang-mui", "thoang-khi", "tham-hut", "it-nhan"],
    pattern: "det-lo",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dolot-brief", "prod-short-linen"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Polo sợi tre pha cotton có bị chảy dáng hơn polo cotton thường không?",
        answer:
          "Tỷ lệ 46% cotton chải kỹ dệt mắt chim giúp giữ phom ổn định, chỉ cần dùng túi giặt lưới và tránh vắt xoắn mạnh.",
      },
    ],
    wishlistCount: 233,
    salesRank: 64,
    createdAt: "2026-11-23T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "soi-xanh-nexus"],
  },

  // 65. Áo Polo Pique Cotton 215gsm Đỏ đô và Đỏ rượu vang
  {
    id: "prod-dn-pl-dodo-doruou",
    slug: "ao-polo-pique-cotton-215gsm-do-do-do-ruou-vang",
    name: "Áo Polo Pique Cotton 215gsm Đỏ đô và Đỏ rượu vang",
    shortName: "Áo Polo Pique Đỏ đô Rượu vang",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 289000,
    image: "img:apparel/dn-polo-dodo-1",
    gallery: [
      "img:apparel/dn-polo-dodo-1",
      "img:apparel/dn-polo-dodo-2",
      "img:apparel/dn-polo-doruou",
    ],
    colors: [
      {
        code: "dodo",
        name: "Đỏ đô",
        hex: "#a82430",
        image: "img:apparel/dn-polo-dodo-1",
      },
      {
        code: "doruou",
        name: "Đỏ rượu vang",
        hex: "#7d2236",
        image: "img:apparel/dn-polo-doruou",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL65",
      [
        {
          code: "dodo",
          name: "Đỏ đô",
          hex: "#a82430",
          image: "img:apparel/dn-polo-dodo-1",
        },
        {
          code: "doruou",
          name: "Đỏ rượu vang",
          hex: "#7d2236",
          image: "img:apparel/dn-polo-doruou",
        },
      ],
      ALL_SIZES,
      289000,
      {
        dodo: {
          S: 12,
          M: 23,
          L: 26,
          XL: 14,
          "2XL": 4,
        },
        doruou: {
          S: 10,
          M: 20,
          L: 24,
          XL: 13,
          "2XL": 0,
        },
      }
    ),
    fabric: "62% Cotton chải kỹ, 35% Polyester thoáng khí, 3% Spandex",
    gsm: 215,
    fit: "Regular fit đứng cổ công sở",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt riêng áo màu đỏ trong hai lần đầu với nước lạnh dưới 30 độ C.",
      "Cài cúc trước khi giặt và phơi mặt trái trong bóng râm.",
    ],
    highlights: [
      "Sắc đỏ đô và đỏ rượu vang trầm ấm tạo điểm nhấn lịch sự cho dịp gặp mặt, sự kiện và đi làm.",
      "Vải mắt chim 215gsm thoáng khí, ít nhăn và giữ cổ thẳng sau nhiều chu kỳ giặt.",
    ],
    description:
      "Áo polo Pique Cotton 215gsm hai sắc đỏ đô và đỏ rượu vang của Sợi Tự Nhiên Đà Nẵng mang lại điểm nhấn nổi bật nhưng vẫn giữ vẻ chững chạc, tinh tế nơi công sở. Chất liệu 62% cotton chải kỹ, 35% sợi thoáng khí và 3% spandex được dệt mắt chim giúp không khí lưu thông liên tục, hạn chế nhàu khi di chuyển bằng xe máy hay ngồi văn phòng cả ngày. Cổ áo dệt rib 1:1 đứng phom không quăn mép, hai cúc đồng màu tối giản và xẻ tà hai bên gọn gàng. Rất phù hợp phối cùng quần tây xám nhạt, quần kaki be hoặc quần jean xanh than. Lưu ý giặt riêng hai lần đầu bằng nước mát dưới 30 độ C, không tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "giu-form", "tham-hut"],
    pattern: "det-lo",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-polo-kem", "prod-short-linen"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu đỏ rượu vang có đậm hơn đỏ đô nhiều không?",
        answer: "Đỏ rượu vang thiên sắc tím trầm chững chạc hơn một tông so với đỏ đô tươi sáng.",
      },
    ],
    wishlistCount: 165,
    salesRank: 65,
    createdAt: "2026-11-24T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 66. Áo Polo Pique Cotton 210gsm Mùa hè Xanh thiên thanh, Vàng nhạt và Trắng
  {
    id: "prod-dn-pl-sang-he",
    slug: "ao-polo-pique-cotton-210gsm-mua-he-xanh-thien-thanh-vang-trang",
    name: "Áo Polo Pique Cotton 210gsm Mùa hè Xanh thiên thanh, Vàng nhạt và Trắng",
    shortName: "Áo Polo Pique Sắc hè sáng",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 289000,
    originalPrice: 329000,
    image: "img:apparel/dn-polo-xanhnhat",
    gallery: [
      "img:apparel/dn-polo-xanhnhat",
      "img:apparel/dn-polo-vangnhat",
      "img:apparel/dn-polo-trang-nam",
    ],
    colors: [
      {
        code: "xanhthienthanh",
        name: "Xanh thiên thanh",
        hex: "#8ec6d6",
        image: "img:apparel/dn-polo-xanhnhat",
      },
      {
        code: "vangnhat",
        name: "Vàng nhạt",
        hex: "#ebd06b",
        image: "img:apparel/dn-polo-vangnhat",
      },
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f5f6f7",
        image: "img:apparel/dn-polo-trang-nam",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL66",
      [
        {
          code: "xanhthienthanh",
          name: "Xanh thiên thanh",
          hex: "#8ec6d6",
          image: "img:apparel/dn-polo-xanhnhat",
        },
        {
          code: "vangnhat",
          name: "Vàng nhạt",
          hex: "#ebd06b",
          image: "img:apparel/dn-polo-vangnhat",
        },
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f5f6f7",
          image: "img:apparel/dn-polo-trang-nam",
        },
      ],
      ALL_SIZES,
      289000,
      {
        xanhthienthanh: {
          S: 15,
          M: 28,
          L: 31,
          XL: 16,
          "2XL": 4,
        },
        vangnhat: {
          S: 11,
          M: 22,
          L: 24,
          XL: 12,
          "2XL": 3,
        },
        trang: {
          S: 17,
          M: 33,
          L: 36,
          XL: 18,
          "2XL": 5,
        },
      }
    ),
    fabric: "65% Cotton chải kỹ, 32% Polyester thoáng khí, 3% Spandex",
    gsm: 210,
    fit: "Regular fit thoáng mát mùa hè",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt chung nhóm đồ sáng màu dưới 30 độ C, cài kín cúc trước khi giặt.",
      "Không dùng nước tẩy clo, phơi râm thoáng gió.",
    ],
    highlights: [
      "Ba tông sáng dịu mắt xanh thiên thanh, vàng nhạt và trắng tinh ít hấp thụ nhiệt nắng.",
      "Định lượng 210gsm dệt mắt chim thoáng nhẹ, kín đáo không mỏng lộ.",
    ],
    description:
      "Dòng áo polo Pique mùa hè của Sợi Tự Nhiên Đà Nẵng mang đến ba sắc sáng tươi mát gồm xanh thiên thanh, vàng nhạt và trắng tinh, giúp phản xạ nhiệt nắng tốt hơn khi di chuyển ngoài trời. Vải dệt mắt chim từ 65% cotton chải kỹ, 32% sợi thoáng khí và 3% spandex ở định lượng 210gsm cân bằng giữa độ thoáng mát và độ dày kín đáo của các tông màu sáng. Cổ dệt rib 1:1 phẳng gọn, đường may vai chắc chắn và xẻ tà hai bên giúp bạn thoải mái suốt ngày làm việc lẫn các chuyến du lịch biển. Phối ăn ý với quần short linen, quần kaki be hoặc quần tây xanh than. Giặt nhẹ dưới 30 độ C cùng đồ sáng màu, không tẩy clo và phơi trong bóng râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "du-lich", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan", "giu-form"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-dn-sl-nam-vangcat"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 70,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo polo màu trắng 210gsm có bị lộ lớp mặc trong không?",
        answer:
          "Cấu trúc dệt mắt chim 210gsm đủ độ dày và kín mắt vải, giữ vẻ chỉn chu kể cả dưới ánh sáng mạnh.",
      },
    ],
    wishlistCount: 219,
    salesRank: 66,
    createdAt: "2026-11-25T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 67. Áo Polo nữ Pique Cotton 205gsm Dáng gọn Trắng và Xanh dương
  {
    id: "prod-dn-pl-nu-congso",
    slug: "ao-polo-nu-pique-cotton-205gsm-trang-xanh-duong",
    name: "Áo Polo nữ Pique Cotton 205gsm Dáng gọn Trắng và Xanh dương",
    shortName: "Áo Polo nữ Pique Trắng Xanh",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 269000,
    image: "img:apparel/dn-polo-nu-trang",
    gallery: ["img:apparel/dn-polo-nu-trang", "img:apparel/dn-polo-nu-xanhduong"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f5f6f7",
        image: "img:apparel/dn-polo-nu-trang",
      },
      {
        code: "xanhduong",
        name: "Xanh dương tươi",
        hex: "#0b87c4",
        image: "img:apparel/dn-polo-nu-xanhduong",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL67",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f5f6f7",
          image: "img:apparel/dn-polo-nu-trang",
        },
        {
          code: "xanhduong",
          name: "Xanh dương tươi",
          hex: "#0b87c4",
          image: "img:apparel/dn-polo-nu-xanhduong",
        },
      ],
      ALL_SIZES,
      269000,
      {
        trang: {
          S: 22,
          M: 30,
          L: 20,
          XL: 9,
          "2XL": 2,
        },
        xanhduong: {
          S: 18,
          M: 25,
          L: 17,
          XL: 8,
          "2XL": 3,
        },
      }
    ),
    fabric: "62% Cotton chải kỹ, 34% Polyester thoáng khí, 4% Spandex",
    gsm: 205,
    fit: "Slim regular nữ chiết eo nhẹ thanh lịch",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới, cài cúc trước khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi trên móc vai nhỏ nơi thoáng mát để giữ dáng cổ nữ gọn gàng.",
    ],
    highlights: [
      "Rập cắt riêng cho nữ với cổ áo nhỏ bản 5,5 cm, tay ngắn gọn vai và chiết eo nhẹ nhàng.",
      "Vải pique 205gsm pha 4% spandex co giãn êm, không nhăn khi ngồi làm việc cả ngày.",
    ],
    description:
      "Áo polo nữ Pique Cotton 205gsm của Sợi Tự Nhiên Đà Nẵng được thiết kế rập riêng cho dáng nữ công sở với bản cổ thanh mảnh 5,5 cm, hàng 3 cúc nhỏ tinh tế và độ lượn eo vừa phải. Chất vải 62% cotton chải kỹ, 34% sợi thoáng khí và 4% spandex tạo bề mặt mắt chim mịn mát, thấm hút mồ hôi nhanh và ít nhăn khi kết hợp cùng quần âu, chân váy chữ A hoặc quần short linen. Hai màu trắng tinh khôi và xanh dương tươi tắn giúp tổng thể sáng sủa, năng động trong văn phòng lẫn buổi gặp gỡ ngoài trời. Cài kín cúc, giặt túi lưới nước mát dưới 30 độ C và phơi râm. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 3 giờ nội thành Đà Nẵng.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "pique-cotton",
    materialLabel: MATERIAL_LABELS["pique-cotton"],
    fitType: "slim",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "it-nhan", "tham-hut", "giu-form"],
    pattern: "det-lo",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dn-sl-nu-becat", "prod-dn-pl-nu-khongtay"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo polo nữ có bị ngắn quá khi sơ vin không?",
        answer:
          "Chiều dài thân áo kích cỡ S đạt 62 cm và M đạt 64 cm, vừa đủ để sơ vin gọn với quần tây cạp cao hoặc thả ngoài đẹp mắt.",
      },
    ],
    wishlistCount: 198,
    salesRank: 67,
    createdAt: "2026-11-26T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 68. Áo Polo nữ Sát nách Pique Sợi tre 200gsm Xanh xám và Kem lanh
  {
    id: "prod-dn-pl-nu-khongtay",
    slug: "ao-polo-nu-sat-nach-pique-soi-tre-200gsm-xanh-xam-trang",
    name: "Áo Polo nữ Sát nách Pique Sợi tre 200gsm Xanh xám và Kem lanh",
    shortName: "Áo Polo nữ Sát nách Sợi tre",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 259000,
    image: "img:apparel/dn-polo-nu-khongtay",
    gallery: ["img:apparel/dn-polo-nu-khongtay", "img:apparel/dn-sl-chitiet-mau"],
    colors: [
      {
        code: "xanhxam",
        name: "Xanh xám",
        hex: "#8e948c",
        image: "img:apparel/dn-polo-nu-khongtay",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL68",
      [
        {
          code: "xanhxam",
          name: "Xanh xám",
          hex: "#8e948c",
          image: "img:apparel/dn-polo-nu-khongtay",
        },
      ],
      ALL_SIZES,
      259000,
      {
        xanhxam: {
          S: 19,
          M: 26,
          L: 18,
          XL: 8,
          "2XL": 2,
        },
      }
    ),
    fabric: "55% Sợi tre Bamboo, 40% Cotton chải kỹ, 5% Spandex",
    gsm: 200,
    fit: "Regular slim nữ sát nách cổ chữ V mở",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới với nước mát dưới 30 độ C, không dùng thuốc tẩy clo.",
      "Phơi ngang nơi râm mát, là hơi ở nhiệt độ thấp dưới 130 độ C.",
    ],
    highlights: [
      "Thiết kế polo sát nách cổ mở không cúc thoáng mát cho mùa hè và chơi thể thao nhẹ như golf, đi bộ.",
      "Pha 55% sợi tre Bamboo mềm mịn, hạn chế mùi và khô thoáng nhanh.",
    ],
    description:
      "Áo polo nữ sát nách cổ chữ V mở của Sợi Tự Nhiên Đà Nẵng mang kiểu dáng thanh lịch, mát nhẹ cho ngày hè nóng bức, du lịch nghỉ dưỡng hoặc các buổi chơi thể thao nhẹ. Chất vải 55% sợi tre Bamboo kết hợp 40% cotton chải kỹ và 5% spandex ở định lượng 200gsm tạo cảm giác rủ mềm, thoáng khí và hạn chế ám mùi mồ hôi suốt ngày dài. Đường khoét nách cắt kín đáo ôm gọn vai không lộ đồ mặc trong, cổ polo dệt rib thanh thoát giữ phom thẳng khi mặc độc lập hay khoác ngoài áo blazer công sở. Sắc xanh xám trung tính dễ phối với quần tây kem, quần short linen be hoặc chân váy trắng. Giặt nhẹ trong túi lưới dưới 30 độ C và phơi râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich", "the-thao"],
    sport: ["di-bo"],
    fabricFeatures: ["khang-mui", "thoang-khi", "tham-hut", "it-nhan"],
    pattern: "det-lo",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dn-sl-nu-becat", "prod-dn-pl-nu-congso"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 84 · Eo 65 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Khoét nách áo polo sát nách có bị rộng lộ nội y không?",
        answer:
          "Đường khoét nách được đo sát theo vòng tay nữ giới và viền gập phẳng nên kín đáo khi giơ tay hoặc di chuyển.",
      },
    ],
    wishlistCount: 181,
    salesRank: 68,
    createdAt: "2026-11-27T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "soi-xanh-nexus"],
  },

  // 69. Quần Short Linen pha Cotton nữ Cạp cao Be cát và Xám kem
  {
    id: "prod-dn-sl-nu-becat",
    slug: "quan-short-linen-pha-cotton-nu-cap-cao-be-cat-xam-kem",
    name: "Quần Short Linen pha Cotton nữ Cạp cao Be cát và Xám kem",
    shortName: "Quần Short Linen nữ Cạp cao",
    categorySlug: "short-linen",
    categoryName: "Short Linen pha Cotton",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 289000,
    originalPrice: 329000,
    image: "img:apparel/dn-sl-nu-becat",
    gallery: [
      "img:apparel/dn-sl-nu-becat",
      "img:apparel/dn-sl-nu-xamkem",
      "img:apparel/dn-sl-chitiet-lanh",
    ],
    colors: [
      {
        code: "becat",
        name: "Be cát",
        hex: "#d9ccb8",
        image: "img:apparel/dn-sl-nu-becat",
      },
      {
        code: "xamkem",
        name: "Xám kem",
        hex: "#d5d3cd",
        image: "img:apparel/dn-sl-nu-xamkem",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-SL69",
      [
        {
          code: "becat",
          name: "Be cát",
          hex: "#d9ccb8",
          image: "img:apparel/dn-sl-nu-becat",
        },
        {
          code: "xamkem",
          name: "Xám kem",
          hex: "#d5d3cd",
          image: "img:apparel/dn-sl-nu-xamkem",
        },
      ],
      ALL_SIZES,
      289000,
      {
        becat: {
          S: 22,
          M: 31,
          L: 21,
          XL: 10,
          "2XL": 3,
        },
        xamkem: {
          S: 17,
          M: 25,
          L: 18,
          XL: 8,
          "2XL": 0,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 195,
    fit: "Relaxed A-line cạp cao buộc nơ eo tôn dáng",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh và giũ phẳng ngay khi lấy ra khỏi máy giặt.",
      "Là hơi nước khi vải còn hơi ẩm để sợi lanh mềm mịn tự nhiên.",
    ],
    highlights: [
      "Cạp cao đai buộc vải đồng chất tôn vòng eo và ống chữ A thoáng rộng tôn chiều cao.",
      "Pha 45% cotton chải kỹ giúp sợi lanh mềm nhanh, giảm nhăn gãy nếp rõ rệt.",
    ],
    description:
      "Quần short nữ cạp cao sợi lanh pha bông của Sợi Tự Nhiên Đà Nẵng mang thiết kế cạp cao thắt đai nhẹ nhàng, tạo tỷ lệ chân dài và che gọn khuyết điểm vòng hông. Thành phần 55% sợi lanh tự nhiên và 45% cotton chải kỹ ở định lượng 195gsm được giặt mềm enzyme giúp chạm dịu da ngay từ lần mặc đầu, thoáng gió vượt trội trong ngày hè trên 35 độ và ít nhăn gãy hơn lanh thuần. Hai túi sườn sâu tiện lợi, ống quần chữ A rộng thoáng dễ kết hợp cùng áo polo nữ, áo thun trắng hoặc áo sơ mi lanh. Hai tông sáng tự nhiên be cát và xám kem thanh nhã cho cả dạo phố lẫn du lịch biển. Giặt nhẹ nước lạnh, giũ phẳng khi phơi và là hơi khi vải còn ẩm nhẹ. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-dn-pl-nu-congso", "prod-dn-linen-kem"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 51,
        measurements: "Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần short linen màu be cát có lớp lót bên trong không?",
        answer:
          "Vải định lượng 195gsm dệt mật độ khá dày, phần túi lót màu be tiệp da nên kín đáo mà vẫn giữ được sự thoáng mát của sợi lanh.",
      },
    ],
    wishlistCount: 247,
    salesRank: 69,
    createdAt: "2026-11-28T10:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["soi-xanh-nexus", "cong-so-gon-gang"],
  },

  // 70. Quần Short Linen pha Cotton Ống đứng Trắng ngà và Kaki be
  {
    id: "prod-dn-sl-nu-trangnga",
    slug: "quan-short-linen-pha-cotton-cong-so-trang-nga-be-kaki",
    name: "Quần Short Linen pha Cotton Ống đứng Trắng ngà và Kaki be",
    shortName: "Quần Short Linen Trắng ngà Kaki",
    categorySlug: "short-linen",
    categoryName: "Short Linen pha Cotton",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 299000,
    image: "img:apparel/dn-sl-nu-trangnga",
    gallery: ["img:apparel/dn-sl-nu-trangnga", "img:apparel/dn-sl-nu-kaki"],
    colors: [
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#edece4",
        image: "img:apparel/dn-sl-nu-trangnga",
      },
      {
        code: "kakibe",
        name: "Kaki be",
        hex: "#bba78e",
        image: "img:apparel/dn-sl-nu-kaki",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-SL70",
      [
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#edece4",
          image: "img:apparel/dn-sl-nu-trangnga",
        },
        {
          code: "kakibe",
          name: "Kaki be",
          hex: "#bba78e",
          image: "img:apparel/dn-sl-nu-kaki",
        },
      ],
      ALL_SIZES,
      299000,
      {
        trangnga: {
          S: 18,
          M: 27,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
        kakibe: {
          S: 15,
          M: 24,
          L: 19,
          XL: 8,
          "2XL": 2,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 205,
    fit: "Tailored Bermuda trên gối có đỉa thắt lưng",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh dưới 30 độ C, tách riêng đồ trắng ngà khỏi đồ sẫm màu.",
      "Phơi kẹp cạp quần trong bóng râm và là hơi nước ở mức vừa.",
    ],
    highlights: [
      "Kiểu quần Bermuda dài gần gối lịch sự, có đỉa cài thắt lưng mặc đẹp cho môi trường công sở thoải mái.",
      "Định lượng 205gsm dày dặn đứng ly, giữ dáng ống thẳng không bám đùi.",
    ],
    description:
      "Quần short Bermuda dáng công sở từ sợi lanh pha bông của Sợi Tự Nhiên Đà Nẵng mang chiều dài thanh lịch ngang trên gối 4 cm, giúp bạn tự tin diện đi làm ngày cuối tuần, gặp gỡ bạn bè hay đi nghỉ dưỡng. Chất vải 55% sợi lanh tự nhiên kết hợp 45% cotton chải kỹ ở định lượng 205gsm đứng ly tốt, kín đáo ngay cả ở bản màu trắng ngà và thoáng khí vượt trội dưới nắng hè. Thiết kế cạp cài cúc có đỉa thắt lưng, hai túi chéo hông và xếp ly trước nhẹ tạo vẻ chỉn chu khi kết hợp cùng áo polo hoặc sơ mi lanh. Giặt nhẹ nước lạnh, giũ phẳng trước khi phơi và là hơi khi vải hơi ẩm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: BOTTOM_SIZE_CHART,
    isNew: true,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "du-lich", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "giu-form", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dn-pl-nu-congso", "prod-dn-pl-nu-khongtay"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 54,
        measurements: "Eo 66 · Mông 92 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần Bermuda linen có kèm thắt lưng không?",
        answer:
          "Sản phẩm không kèm thắt lưng để bạn chủ động phối thắt lưng da nâu hoặc đen sẵn có theo trang phục.",
      },
    ],
    wishlistCount: 193,
    salesRank: 70,
    createdAt: "2026-11-29T10:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["cong-so-gon-gang", "soi-xanh-nexus"],
  },

  // 71. Quần Short Linen pha Cotton nam 7 inch Vàng cát
  {
    id: "prod-dn-sl-nam-vangcat",
    slug: "quan-short-linen-pha-cotton-nam-7-inch-vang-cat",
    name: "Quần Short Linen pha Cotton nam 7 inch Vàng cát",
    shortName: "Quần Short Linen nam Vàng cát",
    categorySlug: "short-linen",
    categoryName: "Short Linen pha Cotton",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 289000,
    image: "img:apparel/dn-sl-nam-vangcat",
    gallery: ["img:apparel/dn-sl-nam-vangcat", "img:apparel/dn-linen-trang-2"],
    colors: [
      {
        code: "vangcat",
        name: "Vàng cát",
        hex: "#d9c48c",
        image: "img:apparel/dn-sl-nam-vangcat",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-SL71",
      [
        {
          code: "vangcat",
          name: "Vàng cát",
          hex: "#d9c48c",
          image: "img:apparel/dn-sl-nam-vangcat",
        },
      ],
      ALL_SIZES,
      289000,
      {
        vangcat: {
          S: 13,
          M: 26,
          L: 29,
          XL: 16,
          "2XL": 4,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 195,
    fit: "Regular fit ống đứng 7 inch thoáng nhẹ",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ nước lạnh dưới 30 độ C, giũ phẳng ngay sau khi giặt.",
      "Phơi kẹp cạp quần nơi râm gió và là hơi nhẹ ở mặt trái.",
    ],
    highlights: [
      "Sắc vàng cát nắng biển dịu mắt, dễ phối cùng áo polo trắng, xanh than hoặc sơ mi lanh.",
      "Sợi lanh pha cotton 195gsm mát da ngay cả dưới thời tiết 35-38 độ C.",
    ],
    description:
      "Quần short nam sợi lanh pha bông màu vàng cát của Sợi Tự Nhiên Đà Nẵng mang kiểu dáng 7 inch gọn trên gối, thích hợp cho những ngày nắng nóng, dạo phố ven biển và các chuyến nghỉ dưỡng. Vải dệt từ 55% sợi lanh tự nhiên và 45% cotton chải kỹ ở định lượng 195gsm đã qua giặt mềm enzyme sinh học giúp bề mặt mượt mà, không gây rát da và ít nhăn gãy khi ngồi lâu. Thiết kế cạp khuy kéo khóa chỉnh chu đi cùng hai túi hông sâu 18 cm và túi sau cài nút chắc chắn. Phối hài hòa với áo polo pique trắng, xanh than hoặc áo thun sợi tre. Giặt nhẹ dưới 30 độ C, tránh thuốc tẩy clo và là hơi khi vải còn ẩm nhẹ. Hỗ trợ đổi trả miễn phí 7 ngày cùng giao nhanh 3 giờ nội thành Đà Nẵng.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "regular",
    occasion: ["du-lich", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-polo-kem", "prod-dn-pl-xanhthan"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần short linen nam 7 inch có dây rút ở cạp không?",
        answer:
          "Mẫu này dùng cạp khuy kéo khóa truyền thống kết hợp thun ẩn nhẹ hai bên hông giúp ôm eo gọn gàng khi mặc với áo polo.",
      },
    ],
    wishlistCount: 174,
    salesRank: 71,
    createdAt: "2026-11-30T10:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["soi-xanh-nexus", "cong-so-gon-gang"],
  },

  // 72. Áo sơ mi Linen pha Cotton 180gsm Cổ trụ Kem lanh và Trắng ngà
  {
    id: "prod-dn-linen-kem",
    slug: "ao-so-mi-linen-pha-cotton-180gsm-kem-lanh-trang-nga",
    name: "Áo sơ mi Linen pha Cotton 180gsm Cổ trụ Kem lanh và Trắng ngà",
    shortName: "Áo Linen Cổ trụ Kem Trắng",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "unisex",
    price: 349000,
    originalPrice: 399000,
    image: "img:apparel/dn-linen-kem-2",
    gallery: ["img:apparel/dn-linen-kem-2", "img:apparel/dn-linen-trang-1"],
    colors: [
      {
        code: "kemlanh",
        name: "Kem lanh mộc",
        hex: "#e8dec6",
        image: "img:apparel/dn-linen-kem-2",
      },
      {
        code: "trangnga",
        name: "Trắng ngà",
        hex: "#f1f0ec",
        image: "img:apparel/dn-linen-trang-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL72",
      [
        {
          code: "kemlanh",
          name: "Kem lanh mộc",
          hex: "#e8dec6",
          image: "img:apparel/dn-linen-kem-2",
        },
        {
          code: "trangnga",
          name: "Trắng ngà",
          hex: "#f1f0ec",
          image: "img:apparel/dn-linen-trang-1",
        },
      ],
      ALL_SIZES,
      349000,
      {
        kemlanh: {
          S: 14,
          M: 28,
          L: 31,
          XL: 16,
          "2XL": 4,
        },
        trangnga: {
          S: 16,
          M: 29,
          L: 27,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 180,
    fit: "Relaxed unisex cổ trụ thoáng mát",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh dưới 30 độ C, cài cúc trước khi giặt và giũ phẳng khi phơi.",
      "Là hơi nước ở mức vừa khi áo còn ẩm nhẹ để giữ vân lanh đẹp tự nhiên.",
    ],
    highlights: [
      "Chất lanh pha bông 180gsm siêu thoáng mát, giặt mềm enzyme dịu da ngay lần mặc đầu.",
      "Hai tông màu mộc không tẩy trắng gắt gồm kem lanh và trắng ngà thanh nhã.",
    ],
    description:
      "Áo sơ mi cổ trụ sợi lanh pha bông của Sợi Tự Nhiên Đà Nẵng đem lại phong thái phóng khoáng, mát lành cho những ngày nắng nóng công sở lẫn các chuyến đi biển cuối tuần. Vải 55% sợi lanh tự nhiên kết hợp 45% cotton chải kỹ định lượng 180gsm có vân sợi mộc đẹp mắt, hút ẩm nhanh và giảm nhăn nhàu rõ rệt so với vải lanh thuần. Phom dáng Relaxed unisex rộng thoáng vai, hàng cúc vỏ sò mờ đồng màu và vạt áo bo nhẹ đẹp mắt dù thả ngoài hay sơ vin. Có hai sắc tự nhiên kem lanh mộc và trắng ngà dễ phối với quần short linen hoặc quần kaki trầm. Giặt nhẹ dưới 30 độ C, không tẩy clo và là hơi nước khi áo hơi ẩm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "relaxed",
    occasion: ["cong-so", "du-lich", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-dn-sl-nu-becat"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 84 · Eo 65 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo lanh cổ trụ có bị xù sợi sau vài lần giặt máy không?",
        answer:
          "Sợi lanh dài pha cotton chải kỹ càng giặt càng mềm dịu, chỉ cần giặt chế độ nhẹ nước mát và tránh vắt tốc độ cao.",
      },
    ],
    wishlistCount: 263,
    salesRank: 72,
    createdAt: "2026-12-01T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus", "cong-so-gon-gang"],
  },

  // 73. Áo thun Sợi tre Bamboo 195gsm Kháng mùi Nâu be và Nâu rêu
  {
    id: "prod-dn-tre-at-naube",
    slug: "ao-thun-soi-tre-bamboo-195gsm-nau-be-nau-reu",
    name: "Áo thun Sợi tre Bamboo 195gsm Kháng mùi Nâu be và Nâu rêu",
    shortName: "Áo thun Sợi tre Nâu be Rêu",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 219000,
    image: "img:apparel/dn-tre-naube",
    gallery: ["img:apparel/dn-tre-naube", "img:apparel/dn-tre-naureu"],
    colors: [
      {
        code: "naube",
        name: "Nâu be",
        hex: "#a88f78",
        image: "img:apparel/dn-tre-naube",
      },
      {
        code: "naureu",
        name: "Nâu rêu",
        hex: "#766e5e",
        image: "img:apparel/dn-tre-naureu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-AT73",
      [
        {
          code: "naube",
          name: "Nâu be",
          hex: "#a88f78",
          image: "img:apparel/dn-tre-naube",
        },
        {
          code: "naureu",
          name: "Nâu rêu",
          hex: "#766e5e",
          image: "img:apparel/dn-tre-naureu",
        },
      ],
      ALL_SIZES,
      219000,
      {
        naube: {
          S: 21,
          M: 29,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
        naureu: {
          S: 16,
          M: 24,
          L: 18,
          XL: 8,
          "2XL": 0,
        },
      }
    ),
    fabric: "70% Sợi tre tự nhiên (Bamboo), 25% Cotton chải kỹ, 5% Spandex",
    gsm: 195,
    fit: "Relaxed fit nữ rủ mềm mát nhẹ",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi ngang nơi râm thoáng để giữ độ rủ mềm của sợi tre tự nhiên.",
    ],
    highlights: [
      "Chứa 70% sợi tre Bamboo tự nhiên mang lại cảm giác chạm mát da và hạn chế mùi suốt ngày.",
      "Hai sắc đất dịu mắt nâu be và nâu rêu hợp cả mặc đi làm nhẹ nhàng lẫn du lịch.",
    ],
    description:
      "Áo thun nữ sợi tre Bamboo của Sợi Tự Nhiên Đà Nẵng được dệt từ 70% sợi tre tự nhiên, 25% cotton chải kỹ và 5% spandex ở định lượng 195gsm. Nhờ đặc tính rỗng vi mô của sợi tre thực vật, bề mặt vải có độ mịn rủ dịu nhẹ cho làn da nhạy cảm, thấm hút ẩm nhanh và hạn chế mùi khó chịu ngay cả trong ngày nắng nóng. Thiết kế phom nữ thoải mái với bản màu nâu be ngắn tay và nâu rêu mềm mại, dễ kết hợp cùng quần short linen, quần ống suông hoặc mặc lót dưới áo vest mỏng. Khuyến nghị cho vào túi giặt lưới, giặt nước mát dưới 30 độ C, không tẩy clo và phơi ngang nơi râm gió. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "relaxed",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["khang-mui", "thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dn-sl-nu-becat", "prod-dolot-brief"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo 70% sợi tre có cần ủi trước khi mặc đi làm không?",
        answer:
          "Sợi tre rủ tự nhiên ít giữ nếp gấp; chỉ cần giũ nhẹ và phơi ngang sau khi giặt là mặt áo phẳng gọn.",
      },
    ],
    wishlistCount: 191,
    salesRank: 73,
    createdAt: "2026-12-02T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus", "co-ban-hang-ngay"],
  },

  // 81. Áo Dệt kim thu đông Cổ lọ 280gsm Be yến mạch và Kem ngà
  {
    id: "prod-hn-pk-beyenmach-kem",
    slug: "ao-det-kim-thu-dong-co-lo-280gsm-be-yen-mach-kem-nga",
    name: "Áo Dệt kim thu đông Cổ lọ 280gsm Be yến mạch và Kem ngà",
    shortName: "Áo Dệt kim Cổ lọ Be Kem",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 389000,
    originalPrice: 449000,
    image: "img:apparel/hn-knit-beyenmach",
    gallery: [
      "img:apparel/hn-knit-beyenmach",
      "img:apparel/hn-knit-kemnga",
      "img:apparel/hn-knit-stack",
    ],
    colors: [
      {
        code: "beyenmach",
        name: "Be yến mạch",
        hex: "#d6cec2",
        image: "img:apparel/hn-knit-beyenmach",
      },
      {
        code: "kemnga",
        name: "Kem ngà",
        hex: "#ede6d8",
        image: "img:apparel/hn-knit-kemnga",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK81",
      [
        {
          code: "beyenmach",
          name: "Be yến mạch",
          hex: "#d6cec2",
          image: "img:apparel/hn-knit-beyenmach",
        },
        {
          code: "kemnga",
          name: "Kem ngà",
          hex: "#ede6d8",
          image: "img:apparel/hn-knit-kemnga",
        },
      ],
      ALL_SIZES,
      389000,
      {
        beyenmach: {
          S: 16,
          M: 27,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
        kemnga: {
          S: 14,
          M: 24,
          L: 18,
          XL: 8,
          "2XL": 2,
        },
      }
    ),
    fabric: "65% Viscose sợi dệt kim mịn, 30% Cotton chải kỹ, 5% Nylon giữ form",
    gsm: 280,
    fit: "Relaxed thu đông giữ ấm êm cổ",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ len mỏng dưới 30 độ C, không vắt xoắn mạnh.",
      "Phơi phẳng trên mặt lưới để sợi dệt kim giữ đúng chiều dài thân áo và bờ vai.",
    ],
    highlights: [
      "Mắt dệt gân dày 280gsm giữ ấm dễ chịu cho tiết trời 14-22 độ C tại miền Bắc mà không gây ngứa cổ.",
      "Bo cổ, cửa tay và gấu áo dệt liền thân đồng đều qua kiểm định 500 nhịp kéo tại xưởng.",
    ],
    description:
      "Áo dệt kim cổ lọ thu đông của Dệt Kim Hà Nội sử dụng máy dệt phẳng truyền thống với sợi 65% viscose mịn, 30% cotton chải kỹ và 5% nylon tăng độ ổn định ở định lượng 280gsm. Bề mặt sợi êm dịu khi tiếp xúc trực tiếp với vùng cổ, giữ nhiệt tốt trong tiết trời lạnh miền Bắc hoặc phòng làm việc điều hòa mà không bí hơi. Thiết kế cổ lọ bản vừa không siết cổ cùng đường xẻ gấu nhẹ giúp dễ phối quần jean, chân váy midi hay khoác ngoài áo măng tô. Hai sắc trung tính be yến mạch và kem ngà dễ phối đồ công sở lẫn dạo phố cuối tuần. Giặt trong túi lưới nước mát dưới 30 độ C, phơi phẳng trên lưới và chỉ hấp hơi cách vải 2 cm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "relaxed",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["giu-form", "it-nhan", "thoang-khi"],
    pattern: "gan",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-jogger-terry", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 83 · Eo 64 · Mông 91 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dệt kim cổ lọ 280gsm có bị ngứa như len cừu thô không?",
        answer:
          "Sợi viscose pha cotton hoàn toàn không có vảy lông thô nên chạm rất êm và dịu với làn da vùng cổ.",
      },
    ],
    wishlistCount: 256,
    salesRank: 81,
    createdAt: "2026-11-19T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 82. Áo Dệt kim mịn Cổ lọ 250gsm Đỏ đô và Xanh xô thơm
  {
    id: "prod-hn-pk-do-xanhxo",
    slug: "ao-det-kim-min-co-lo-250gsm-do-do-xanh-xo-thom",
    name: "Áo Dệt kim mịn Cổ lọ 250gsm Đỏ đô và Xanh xô thơm",
    shortName: "Áo Dệt kim Đỏ đô Xanh xô",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 379000,
    image: "img:apparel/hn-knit-dodo-1",
    gallery: [
      "img:apparel/hn-knit-dodo-1",
      "img:apparel/hn-knit-dodo-2",
      "img:apparel/hn-knit-xanhxo",
    ],
    colors: [
      {
        code: "dodo",
        name: "Đỏ đô",
        hex: "#a82028",
        image: "img:apparel/hn-knit-dodo-1",
      },
      {
        code: "xanhxo",
        name: "Xanh xô thơm",
        hex: "#6f887d",
        image: "img:apparel/hn-knit-xanhxo",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK82",
      [
        {
          code: "dodo",
          name: "Đỏ đô",
          hex: "#a82028",
          image: "img:apparel/hn-knit-dodo-1",
        },
        {
          code: "xanhxo",
          name: "Xanh xô thơm",
          hex: "#6f887d",
          image: "img:apparel/hn-knit-xanhxo",
        },
      ],
      ALL_SIZES,
      379000,
      {
        dodo: {
          S: 15,
          M: 26,
          L: 19,
          XL: 8,
          "2XL": 2,
        },
        xanhxo: {
          S: 13,
          M: 22,
          L: 17,
          XL: 7,
          "2XL": 0,
        },
      }
    ),
    fabric: "70% Viscose sợi mảnh dệt phẳng, 30% Nylon chống nhăn",
    gsm: 250,
    fit: "Regular fit rủ mềm gọn vai",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt riêng màu đỏ đô ở hai lần đầu trong túi lưới nước mát dưới 30 độ C.",
      "Phơi phẳng trên mặt lưới, không treo móc khi áo còn ướt nặng nước.",
    ],
    highlights: [
      "Sợi viscose mảnh dệt phẳng 250gsm mượt tay, rủ tự nhiên và chống nhăn khi mặc trong áo khoác.",
      "Hai tông thu đông sang trọng đỏ đô nổi bật và xanh xô thơm dịu mắt.",
    ],
    description:
      "Áo dệt kim mịn cổ lọ hai sắc đỏ đô và xanh xô thơm của Dệt Kim Hà Nội được dệt bằng máy dệt phẳng tinh xảo từ 70% viscose sợi mảnh và 30% nylon ở định lượng 250gsm. Mật độ mũi dệt đều được soi kiểm trên bàn sáng giúp mặt vải mịn màng, rủ nhẹ theo dáng người và không bị xù lông khi mặc cọ xát bên trong áo blazer hoặc áo khoác dạ. Cổ lọ cao 7 cm đứng dáng vừa đủ giữ ấm vùng cổ ngày trở gió. Phom Regular dễ mặc cho cả đi làm văn phòng lẫn dạo phố mùa thu đông. Cho vào túi giặt lưới ở chế độ len mỏng dưới 30 độ C, ép nhẹ nước không vắt xoắn và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["it-nhan", "giu-form", "thoang-khi"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-hn-jt-dentuyen", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 82 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dệt kim 250gsm có mặc được bên trong áo vest mà không bị cộm tay không?",
        answer:
          "Độ dày 250gsm thuộc nhóm dệt kim mịn trung bình, tay áo gọn giúp mặc layer rất mượt bên trong vest hoặc áo khoác.",
      },
    ],
    wishlistCount: 218,
    salesRank: 82,
    createdAt: "2026-11-20T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 83. Áo Dệt kim nam Cổ lọ gân dọc 270gsm Xám chì
  {
    id: "prod-hn-pk-nam-xamchi",
    slug: "ao-det-kim-nam-co-lo-gan-doc-270gsm-xam-chi",
    name: "Áo Dệt kim nam Cổ lọ gân dọc 270gsm Xám chì",
    shortName: "Áo Dệt kim nam Xám chì",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nam",
    price: 399000,
    originalPrice: 459000,
    image: "img:apparel/hn-knit-nam-xamchi",
    gallery: ["img:apparel/hn-knit-nam-xamchi", "img:apparel/hn-knit-zip-chitiet"],
    colors: [
      {
        code: "xamchi",
        name: "Xám chì",
        hex: "#4a4f54",
        image: "img:apparel/hn-knit-nam-xamchi",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK83",
      [
        {
          code: "xamchi",
          name: "Xám chì",
          hex: "#4a4f54",
          image: "img:apparel/hn-knit-nam-xamchi",
        },
      ],
      ALL_SIZES,
      399000,
      {
        xamchi: {
          S: 10,
          M: 24,
          L: 29,
          XL: 15,
          "2XL": 4,
        },
      }
    ),
    fabric: "68% Viscose sợi mảnh, 27% Cotton chải kỹ, 5% Nylon giữ form",
    gsm: 270,
    fit: "Slim tailored nam ôm gọn vai ngực",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới chế độ len mỏng dưới 30 độ C, không vắt xoắn mạnh.",
      "Phơi phẳng trên mặt lưới và hấp hơi nước nhẹ ở khoảng cách 2 cm.",
    ],
    highlights: [
      "Kết cấu dệt gân dọc 2:2 đàn hồi tự nhiên theo khuôn ngực và bờ vai nam giới.",
      "Màu xám chì lịch lãm thay thế áo sơ mi khi phối dưới áo blazer hoặc mặc độc lập mùa lạnh.",
    ],
    description:
      "Áo dệt kim nam cổ lọ gân dọc màu xám chì của Dệt Kim Hà Nội kế thừa kỹ thuật dệt phẳng truyền thống, tạo nên bề mặt gân 2:2 sắc nét giúp dáng người trông gọn gàng và cao ráo hơn. Thành phần 68% viscose sợi mảnh, 27% cotton chải kỹ và 5% nylon ở định lượng 270gsm mang lại độ ấm vừa phải cho mùa thu đông, chạm êm trên da và giữ phẳng không nhăn khi khoác ngoài blazer công sở. Cổ lọ dệt gân hai lớp đứng phom không chảy gập, bo tay và bo gấu đàn hồi bền qua nhiều chu kỳ giặt. Phom Slim tailored ôm gọn vai; nếu thích mặc rộng rãi hơn nên tăng một kích cỡ. Giặt túi lưới nước mát dưới 30 độ C và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich"],
    sport: [],
    fabricFeatures: ["giu-form", "it-nhan", "thoang-khi"],
    pattern: "gan",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-jogger-tech", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Phom áo dệt kim nam có nhỏ hơn áo polo pique không?",
        answer:
          "Phom Slim của Dệt Kim Hà Nội ôm gọn vai hơn khoảng 2 cm so với dáng Regular; thích rộng rãi nên chọn tăng một kích cỡ.",
      },
    ],
    wishlistCount: 241,
    salesRank: 83,
    createdAt: "2026-11-21T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 84. Áo Dệt kim gân Cổ lọ 260gsm Xám tiêu và Xám bạc
  {
    id: "prod-hn-pk-xamtieu-xambac",
    slug: "ao-det-kim-gan-co-lo-260gsm-xam-tieu-xam-bac",
    name: "Áo Dệt kim gân Cổ lọ 260gsm Xám tiêu và Xám bạc",
    shortName: "Áo Dệt kim Xám tiêu Xám bạc",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 379000,
    image: "img:apparel/hn-knit-xamtieu",
    gallery: ["img:apparel/hn-knit-xamtieu", "img:apparel/hn-knit-xambac"],
    colors: [
      {
        code: "xamtieu",
        name: "Xám tiêu",
        hex: "#8e9499",
        image: "img:apparel/hn-knit-xamtieu",
      },
      {
        code: "xambac",
        name: "Xám bạc",
        hex: "#b7bec4",
        image: "img:apparel/hn-knit-xambac",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK84",
      [
        {
          code: "xamtieu",
          name: "Xám tiêu",
          hex: "#8e9499",
          image: "img:apparel/hn-knit-xamtieu",
        },
        {
          code: "xambac",
          name: "Xám bạc",
          hex: "#b7bec4",
          image: "img:apparel/hn-knit-xambac",
        },
      ],
      ALL_SIZES,
      379000,
      {
        xamtieu: {
          S: 15,
          M: 25,
          L: 18,
          XL: 9,
          "2XL": 3,
        },
        xambac: {
          S: 12,
          M: 21,
          L: 16,
          XL: 7,
          "2XL": 2,
        },
      }
    ),
    fabric: "70% Viscose sợi mảnh melange, 30% Nylon giữ form",
    gsm: 260,
    fit: "Regular slim gọn gàng mặc đơn hoặc layer",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới giặt nước mát dưới 30 độ C chế độ len mỏng.",
      "Ép nhẹ nước không vắt xoắn và phơi phẳng trên lưới thoáng gió.",
    ],
    highlights: [
      "Hai sắc xám tiêu và xám bạc sáng mặt, dễ phối cùng áo khoác dạ đen, kem hoặc xanh than.",
      "Cổ lọ gập đôi giữ ấm tốt vùng cổ mà không gây nặng nề hay cộm vai.",
    ],
    description:
      "Áo dệt kim gân cổ lọ hai tông xám tiêu và xám bạc của Dệt Kim Hà Nội là lớp áo thu đông cơ bản cho thời tiết se lạnh và văn phòng điều hòa. Vải dệt từ 70% viscose sợi mảnh xe vân melange và 30% nylon ở định lượng 260gsm giúp bề mặt vải mềm mịn, bền màu và hạn chế vón hạt sau nhiều chu kỳ giặt. Phần cổ lọ dệt gân co giãn êm vừa vặn, cửa tay bo gọn chắn gió lùa khi chạy xe sáng sớm. Phối hài hòa cùng quần jogger đen, quần âu ống đứng hoặc chân váy len. Khuyến nghị dùng túi giặt lưới dưới 30 độ C, không vắt xoắn và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành Hà Nội.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "slim",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["giu-form", "it-nhan", "thoang-khi"],
    pattern: "gan",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-hn-jt-xamsang-muoitieu", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dệt kim màu xám tiêu có dễ bị xù lông ở vùng nách không?",
        answer:
          "Tỷ lệ 30% sợi nylon mảnh tăng độ bền ma sát, hạn chế tối đa xù lông khi giặt đúng cách trong túi lưới.",
      },
    ],
    wishlistCount: 179,
    salesRank: 84,
    createdAt: "2026-11-22T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 85. Áo Dệt kim thu đông 270gsm Nâu hạt dẻ và Xanh than cài cúc
  {
    id: "prod-hn-pk-nau-xanhthan",
    slug: "ao-det-kim-thu-dong-270gsm-nau-hat-de-xanh-than",
    name: "Áo Dệt kim thu đông 270gsm Nâu hạt dẻ và Xanh than cài cúc",
    shortName: "Áo Dệt kim Nâu Xanh than",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 389000,
    image: "img:apparel/hn-knit-nauhatde",
    gallery: [
      "img:apparel/hn-knit-nauhatde",
      "img:apparel/hn-knit-xanhthan-cardigan",
      "img:apparel/hn-knit-soi-nau",
    ],
    colors: [
      {
        code: "nauhatde",
        name: "Nâu hạt dẻ",
        hex: "#7a442c",
        image: "img:apparel/hn-knit-nauhatde",
      },
      {
        code: "xanhthan",
        name: "Xanh than cài cúc",
        hex: "#1e365c",
        image: "img:apparel/hn-knit-xanhthan-cardigan",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK85",
      [
        {
          code: "nauhatde",
          name: "Nâu hạt dẻ",
          hex: "#7a442c",
          image: "img:apparel/hn-knit-nauhatde",
        },
        {
          code: "xanhthan",
          name: "Xanh than cài cúc",
          hex: "#1e365c",
          image: "img:apparel/hn-knit-xanhthan-cardigan",
        },
      ],
      ALL_SIZES,
      389000,
      {
        nauhatde: {
          S: 14,
          M: 24,
          L: 18,
          XL: 8,
          "2XL": 3,
        },
        xanhthan: {
          S: 12,
          M: 20,
          L: 16,
          XL: 7,
          "2XL": 0,
        },
      }
    ),
    fabric: "65% Viscose sợi mảnh, 30% Cotton chải kỹ, 5% Nylon",
    gsm: 270,
    fit: "Regular fit thu đông ấm áp dễ phối",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cài kín cúc và cho vào túi giặt lưới khi giặt máy chế độ len mỏng dưới 30 độ C.",
      "Phơi phẳng trên mặt lưới nơi thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Bảng màu thu đông ấm áp gồm nâu hạt dẻ cổ tròn và xanh than dệt thừng cài cúc gỗ mờ.",
      "Sợi cotton pha viscose 270gsm mềm mại, thoáng khí và giữ nhiệt ổn định.",
    ],
    description:
      "Dòng áo dệt kim thu đông của Dệt Kim Hà Nội kết hợp sợi 65% viscose, 30% cotton chải kỹ và 5% nylon ở định lượng 270gsm, mang đến độ mềm ấm dễ chịu cho tiết trời se lạnh từ tháng 10 đến tháng 3. Bản màu nâu hạt dẻ có kiểu dệt gân nổi ấm áp tôn da, còn bản màu xanh than thiết kế hàng cúc mờ phía trước giúp bạn mặc như áo cài cúc hoặc khoác nhẹ bên ngoài áo thun trắng. Đường ráp vai và cổ tay hoàn thiện liền mạch không cộm chỉ, giữ độ đàn hồi bền qua nhiều mùa lạnh. Khuyến nghị cài cúc và dùng túi giặt lưới ở nhiệt độ dưới 30 độ C, phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi. Giao nhanh 2-4 giờ nội thành Hà Nội với các đơn đặt trước 17 giờ mỗi ngày.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["giu-form", "thoang-khi", "it-nhan"],
    pattern: "gan",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-hn-jt-dentuyen", "prod-hn-tt-cotrung-thudong"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Ngực 84 · Eo 65 · Mông 91 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Bản xanh than cài cúc có thể mặc khoác ngoài áo sơ mi không?",
        answer:
          "Phom Regular vừa vặn vai giúp bạn mặc độc lập gọn gàng hoặc khoác mở cúc bên ngoài áo thun mỏng và sơ mi công sở.",
      },
    ],
    wishlistCount: 194,
    salesRank: 85,
    createdAt: "2026-11-23T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 86. Áo Dệt kim mịn Cổ cao 255gsm Hồng phấn và Tím than
  {
    id: "prod-hn-pk-hongphan-timthan",
    slug: "ao-det-kim-min-co-cao-255gsm-hong-phan-tim-than",
    name: "Áo Dệt kim mịn Cổ cao 255gsm Hồng phấn và Tím than",
    shortName: "Áo Dệt kim Hồng phấn Tím than",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 369000,
    image: "img:apparel/hn-knit-hongphan",
    gallery: [
      "img:apparel/hn-knit-hongphan",
      "img:apparel/hn-knit-timthan",
      "img:apparel/hn-knit-bangmau",
    ],
    colors: [
      {
        code: "hongphan",
        name: "Hồng phấn",
        hex: "#e6c6c8",
        image: "img:apparel/hn-knit-hongphan",
      },
      {
        code: "timthan",
        name: "Tím than",
        hex: "#3c3b7a",
        image: "img:apparel/hn-knit-timthan",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK86",
      [
        {
          code: "hongphan",
          name: "Hồng phấn",
          hex: "#e6c6c8",
          image: "img:apparel/hn-knit-hongphan",
        },
        {
          code: "timthan",
          name: "Tím than",
          hex: "#3c3b7a",
          image: "img:apparel/hn-knit-timthan",
        },
      ],
      ALL_SIZES,
      369000,
      {
        hongphan: {
          S: 16,
          M: 25,
          L: 17,
          XL: 8,
          "2XL": 2,
        },
        timthan: {
          S: 13,
          M: 22,
          L: 16,
          XL: 7,
          "2XL": 3,
        },
      }
    ),
    fabric: "70% Viscose sợi mảnh, 30% Nylon chống nhăn",
    gsm: 255,
    fit: "Slim fit nữ êm nhẹ thanh lịch",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới chế độ nhẹ dưới 30 độ C, tách riêng màu hồng phấn và tím than.",
      "Phơi phẳng trên mặt lưới thoáng gió, chỉ hấp hơi nhiệt thấp.",
    ],
    highlights: [
      "Mặt sợi viscose mảnh 255gsm mướt mịn, không tích điện khó chịu trong ngày hanh khô miền Bắc.",
      "Hai lựa chọn hồng phấn ngọt dịu và tím than cá tính cho mùa thu đông.",
    ],
    description:
      "Áo dệt kim mịn cổ cao hai màu hồng phấn và tím than của Dệt Kim Hà Nội được hoàn thiện trên máy dệt phẳng chính xác từ 70% viscose sợi mảnh và 30% nylon ở định lượng 255gsm. Kết cấu sợi mịn giúp hạn chế tình trạng tích điện bám da trong những ngày đông hanh khô, đồng thời giữ dáng gọn gàng không nhàu khi gấp trong tủ hay hành lý công tác. Cổ cao bản gân ôm dịu phần cổ, chiều dài thân áo vừa vặn dễ sơ vin cùng chân váy chữ A hoặc quần âu cạp cao. Khuyến nghị dùng túi giặt lưới dưới 30 độ C, không vắt xoắn mạnh và phơi phẳng trên lưới. Sản phẩm áp dụng đổi trả miễn phí trong 7 ngày tận nơi. Dịch vụ giao nhanh 2-4 giờ nội thành Hà Nội và đổi kích cỡ hai chiều giúp chọn cỡ dễ dàng hơn.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "slim",
    occasion: ["cong-so", "hang-ngay"],
    sport: [],
    fabricFeatures: ["it-nhan", "giu-form", "thoang-khi"],
    pattern: "gan",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-hn-jt-nu-sacmau", "prod-hn-tt-cotrung-thudong"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dệt kim màu hồng phấn có dễ bị kéo sợi không?",
        answer:
          "Mắt dệt khít và sợi viscose pha nylon dẻo dai giúp hạn chế móc chỉ; lưu ý không giặt chung với đồ có khóa kéo sắc.",
      },
    ],
    wishlistCount: 172,
    salesRank: 86,
    createdAt: "2026-11-24T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 87. Áo Dệt kim mịn Viscose 240gsm Cổ thấp Trắng kem và Be sáng
  {
    id: "prod-hn-pk-viscose-trangkem",
    slug: "ao-det-kim-min-viscose-240gsm-trang-kem-be-sang",
    name: "Áo Dệt kim mịn Viscose 240gsm Cổ thấp Trắng kem và Be sáng",
    shortName: "Áo Dệt kim Viscose Trắng Be",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 359000,
    image: "img:apparel/hn-knit-trangkem",
    gallery: [
      "img:apparel/hn-knit-trangkem",
      "img:apparel/hn-knit-besang",
      "img:apparel/hn-knit-kem-luoi",
    ],
    colors: [
      {
        code: "trangkem",
        name: "Trắng kem",
        hex: "#f0ece3",
        image: "img:apparel/hn-knit-trangkem",
      },
      {
        code: "besang",
        name: "Be sáng",
        hex: "#dbc8ae",
        image: "img:apparel/hn-knit-besang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK87",
      [
        {
          code: "trangkem",
          name: "Trắng kem",
          hex: "#f0ece3",
          image: "img:apparel/hn-knit-trangkem",
        },
        {
          code: "besang",
          name: "Be sáng",
          hex: "#dbc8ae",
          image: "img:apparel/hn-knit-besang",
        },
      ],
      ALL_SIZES,
      359000,
      {
        trangkem: {
          S: 17,
          M: 28,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
        besang: {
          S: 15,
          M: 24,
          L: 17,
          XL: 8,
          "2XL": 2,
        },
      }
    ),
    fabric: "72% Viscose sợi mảnh, 28% Nylon thoáng khí",
    gsm: 240,
    fit: "Slim regular nữ mềm rủ cho tiết trời mát",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới giặt nước mát dưới 30 độ C chung đồ sáng màu.",
      "Phơi phẳng trên mặt lưới thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Định lượng 240gsm mỏng nhẹ hơn len dày, lý tưởng cho giao mùa thu hoặc ngồi phòng điều hòa quanh năm.",
      "Hai tông sáng trắng kem và be sáng thanh nhã, dễ phối quần tây trắng, be hoặc xanh than.",
    ],
    description:
      "Áo dệt kim mịn Viscose 240gsm cổ thấp của Dệt Kim Hà Nội hướng tới thời tiết giao mùa mát mẻ và không gian văn phòng điều hòa quanh năm. Chất liệu 72% viscose sợi mảnh và 28% nylon tạo mặt vải gân mảnh mềm rủ, thoáng khí và co giãn êm theo chuyển động vai tay. Cổ thấp đứng nhẹ 3 cm mang vẻ thanh lịch gọn gàng mà không gây nóng bí như cổ lọ cao. Hai sắc trắng kem và be sáng nhẹ nhàng dễ kết hợp cùng quần tây ống suông, chân váy xếp ly hoặc khoác blazer đi họp. Giặt nhẹ trong túi lưới dưới 30 độ C, ép nhẹ nước không vắt xoắn và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi. Sản phẩm có đủ 5 kích cỡ từ S đến 2XL kèm giao nhanh 2-4 giờ nội thành Hà Nội.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "slim",
    occasion: ["cong-so", "hang-ngay"],
    sport: [],
    fabricFeatures: ["it-nhan", "thoang-khi", "giu-form"],
    pattern: "gan",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-polo-detkim", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo màu trắng kem 240gsm có mỏng lộ lớp trong không?",
        answer:
          "Cấu trúc dệt gân dày 240gsm ôm kín mặt vải, chỉ cần phối nội y màu da sáng là đảm bảo kín đáo nơi công sở.",
      },
    ],
    wishlistCount: 207,
    salesRank: 87,
    createdAt: "2026-11-25T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 88. Áo Dệt kim Cổ tròn Thu đông 290gsm Sọc xanh than và Trắng kem
  {
    id: "prod-hn-pk-soc-xanhthan",
    slug: "ao-det-kim-co-tron-thu-dong-290gsm-soc-xanh-than-kem-nga",
    name: "Áo Dệt kim Cổ tròn Thu đông 290gsm Sọc xanh than và Trắng kem",
    shortName: "Áo Dệt kim Cổ tròn 290gsm",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 369000,
    originalPrice: 419000,
    image: "img:apparel/hn-knit-soc-xanhthan",
    gallery: [
      "img:apparel/hn-knit-soc-xanhthan",
      "img:apparel/hn-knit-trang-van",
      "img:apparel/hn-knit-yenmach-suong",
    ],
    colors: [
      {
        code: "socxanhthan",
        name: "Sọc xanh than xám",
        hex: "#2a3550",
        image: "img:apparel/hn-knit-soc-xanhthan",
      },
      {
        code: "trangkem",
        name: "Trắng kem dệt vặn thừng",
        hex: "#f1f0ec",
        image: "img:apparel/hn-knit-trang-van",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK88",
      [
        {
          code: "socxanhthan",
          name: "Sọc xanh than xám",
          hex: "#2a3550",
          image: "img:apparel/hn-knit-soc-xanhthan",
        },
        {
          code: "trangkem",
          name: "Trắng kem dệt vặn thừng",
          hex: "#f1f0ec",
          image: "img:apparel/hn-knit-trang-van",
        },
      ],
      ALL_SIZES,
      369000,
      {
        socxanhthan: {
          S: 14,
          M: 27,
          L: 30,
          XL: 15,
          "2XL": 4,
        },
        trangkem: {
          S: 13,
          M: 24,
          L: 22,
          XL: 11,
          "2XL": 3,
        },
      }
    ),
    fabric: "60% Cotton chải kỹ dệt kim, 35% Viscose, 5% Nylon giữ form",
    gsm: 290,
    fit: "Relaxed unisex cổ tròn mặc ngoài sơ mi",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới chế độ nhẹ dưới 30 độ C, không vắt xoắn mạnh.",
      "Phơi phẳng trên lưới để giữ đúng chiều dài thân áo và bo gấu.",
    ],
    highlights: [
      "Định lượng dày ấm 290gsm với 60% sợi cotton chải kỹ thoáng da, mặc đẹp cả khi khoác ngoài áo sơ mi.",
      "Hai phiên bản sọc xanh than xám trẻ trung và trắng kem dệt vặn thừng cổ điển.",
    ],
    description:
      "Áo dệt kim cổ tròn thu đông định lượng 290gsm của Dệt Kim Hà Nội sử dụng tỷ lệ 60% cotton chải kỹ, 35% viscose mềm và 5% nylon giữ dáng, tạo sự cân bằng giữa độ dày ấm áp và cảm giác thoáng khí không bí mồ hôi. Thiết kế cổ tròn bo gân dày 2,8 cm có độ mở vừa vặn để mặc đơn hoặc lồng bên ngoài áo sơ mi cổ bẻ công sở. Hai lựa chọn gồm bản sọc ngang xanh than xám nam nữ đều hợp và bản trắng kem dệt họa tiết vặn thừng thanh nhã. Toàn bộ bo cổ tay và bo gấu được kiểm định độ hồi phục qua 500 nhịp kéo tại xưởng Minh Khai. Giặt túi lưới dưới 30 độ C và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "relaxed",
    occasion: ["hang-ngay", "cong-so", "du-lich"],
    sport: [],
    fabricFeatures: ["giu-form", "thoang-khi", "it-nhan"],
    pattern: "phoi-mau",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-jogger-terry", "prod-hn-tt-cotrung-thudong"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 166,
        weightKg: 54,
        measurements: "Ngực 84 · Eo 65 · Mông 92 cm",
        wearingSize: "M",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo cổ tròn 290gsm có dùng được cho cả nam và nữ không?",
        answer:
          "Phom Relaxed unisex đủ 5 kích cỡ từ S đến 2XL phù hợp cả nam và nữ mặc đi làm hoặc du lịch vùng cao.",
      },
    ],
    wishlistCount: 229,
    salesRank: 88,
    createdAt: "2026-11-26T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 89. Quần Jogger Nỉ chân cua 320gsm Xám sáng và Xám muối tiêu
  {
    id: "prod-hn-jt-xamsang-muoitieu",
    slug: "quan-jogger-ni-chan-cua-320gsm-xam-sang-xam-muoi-tieu",
    name: "Quần Jogger Nỉ chân cua 320gsm Xám sáng và Xám muối tiêu",
    shortName: "Quần Jogger Nỉ Xám sáng",
    categorySlug: "jogger-terry",
    categoryName: "Jogger Nỉ chân cua",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 359000,
    originalPrice: 409000,
    image: "img:apparel/hn-jt-xamsang",
    gallery: [
      "img:apparel/hn-jt-xamsang",
      "img:apparel/hn-jt-muoitieu",
      "img:apparel/hn-jt-xam-flatlay",
    ],
    colors: [
      {
        code: "xamsang",
        name: "Xám sáng",
        hex: "#c8cdd1",
        image: "img:apparel/hn-jt-xamsang",
      },
      {
        code: "muoitieu",
        name: "Xám muối tiêu",
        hex: "#9ca3a9",
        image: "img:apparel/hn-jt-muoitieu",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JT89",
      [
        {
          code: "xamsang",
          name: "Xám sáng",
          hex: "#c8cdd1",
          image: "img:apparel/hn-jt-xamsang",
        },
        {
          code: "muoitieu",
          name: "Xám muối tiêu",
          hex: "#9ca3a9",
          image: "img:apparel/hn-jt-muoitieu",
        },
      ],
      ALL_SIZES,
      359000,
      {
        xamsang: {
          S: 15,
          M: 30,
          L: 32,
          XL: 16,
          "2XL": 5,
        },
        muoitieu: {
          S: 14,
          M: 28,
          L: 31,
          XL: 15,
          "2XL": 4,
        },
      }
    ),
    fabric: "82% Cotton French Terry 320gsm, 18% Polyester giữ form gối",
    gsm: 320,
    fit: "Tapered jogger thu gọn cổ chân không phồng gối",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Lộn trái khi giặt máy nước mát dưới 30 độ C để giữ mặt vải mịn lâu dài.",
      "Phơi kẹp ngang cạp quần ở nơi thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Mặt trong dệt vòng chân cua 320gsm thoáng khí, không rụng lông vào tất như nỉ cào bông.",
      "Cạp chun bản 4,5 cm kèm dây rút cotton đầu bọc kim loại bền chắc.",
    ],
    description:
      "Quần jogger nỉ chân cua 320gsm hai tông sáng xám sáng và xám muối tiêu của Dệt Kim Hà Nội dệt từ 82% cotton French Terry kết hợp 18% polyester giúp đứng ống và hạn chế phồng đầu gối sau nhiều giờ ngồi làm việc hay lái xe. Mặt trong dệt vòng thoáng khí không cào bông nên không rụng bụi vải vào tất và mặc dễ chịu từ thu sang xuân. Phom Tapered thu gọn xuống cổ chân với bo gấu dệt gân bản 5 cm đàn hồi chắc chắn, hai túi hông sâu đựng điện thoại và dây rút đầu bọc kim loại gọn đẹp. Lộn trái khi giặt máy nước mát dưới 30 độ C, không tẩy clo và phơi kẹp cạp nơi râm mát. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành Hà Nội.",
    sizeChart: JOGGER_SIZE_CHART,
    material: "french-terry",
    materialLabel: MATERIAL_LABELS["french-terry"],
    fitType: "regular",
    occasion: ["hang-ngay", "the-thao", "du-lich", "mac-nha"],
    sport: ["di-bo", "gym"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-hn-pk-soc-xanhthan", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Eo 65 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần nỉ chân cua 320gsm màu xám sáng có bị phồng gối khi mặc cả ngày không?",
        answer:
          "Tỷ lệ 18% polyester dệt lõi định hình giúp đầu gối hồi dáng rất tốt sau khi đứng dậy và sau mỗi lần giặt.",
      },
    ],
    wishlistCount: 244,
    salesRank: 89,
    createdAt: "2026-11-27T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["co-ban-hang-ngay", "chay-bo-tap-luyen"],
  },

  // 90. Quần Jogger Nỉ chân cua 320gsm Bo gấu Đen tuyền
  {
    id: "prod-hn-jt-dentuyen",
    slug: "quan-jogger-ni-chan-cua-320gsm-bo-gau-den-tuyen",
    name: "Quần Jogger Nỉ chân cua 320gsm Bo gấu Đen tuyền",
    shortName: "Quần Jogger Nỉ Đen tuyền",
    categorySlug: "jogger-terry",
    categoryName: "Jogger Nỉ chân cua",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 359000,
    image: "img:apparel/hn-jt-den-1",
    gallery: ["img:apparel/hn-jt-den-1", "img:apparel/hn-jt-den-2", "img:apparel/hn-jt-den-3"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1b1f23",
        image: "img:apparel/hn-jt-den-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JT90",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1b1f23",
          image: "img:apparel/hn-jt-den-1",
        },
      ],
      ALL_SIZES,
      359000,
      {
        den: {
          S: 18,
          M: 35,
          L: 39,
          XL: 21,
          "2XL": 6,
        },
      }
    ),
    fabric: "82% Cotton French Terry 320gsm, 18% Polyester giữ form",
    gsm: 320,
    fit: "Slim tapered thu gọn bắp chân tôn dáng giày",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Lộn trái trước khi giặt nước mát dưới 30 độ C để giữ sắc đen sâu không bám xơ.",
      "Phơi trong bóng râm thoáng gió, không dùng thuốc tẩy clo.",
    ],
    highlights: [
      "Sắc đen tuyền nhuộm hoạt tính bền màu, làm gọn đôi chân và dễ phối mọi đôi sneaker.",
      "Bo gấu bản 5 cm ôm cổ chân chắc chắn qua thử nghiệm giãn cơ học tại xưởng.",
    ],
    description:
      "Quần jogger nỉ chân cua màu đen tuyền 320gsm của Dệt Kim Hà Nội là món đồ chủ lực mùa thu đông nhờ phom dáng gọn gàng và độ bền màu cao. Nền vải 82% cotton French Terry pha 18% polyester dệt vòng mặt trong mang lại độ dày vừa ấm áp vừa thông thoáng, hạn chế xù lông và giữ đứng ống gối suốt ngày dài di chuyển. Cạp chun bản rộng 4,5 cm may ba đường chỉ chống lật thun kết hợp dây rút chắc chắn và hai túi hông sâu đựng vừa điện thoại 6,7 inch. Sắc đen tuyền dễ dàng phối cùng áo dệt kim sáng màu, áo polo hay áo khoác gió cho cả đi làm ngày thoải mái lẫn tập luyện nhẹ. Lộn trái khi giặt nước mát dưới 30 độ C và phơi nơi râm mát. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: JOGGER_SIZE_CHART,
    material: "french-terry",
    materialLabel: MATERIAL_LABELS["french-terry"],
    fitType: "slim",
    occasion: ["hang-ngay", "the-thao", "du-lich"],
    sport: ["di-bo", "gym"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-hn-pk-nam-xamchi", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 166,
        weightKg: 54,
        measurements: "Eo 65 · Mông 92 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần nỉ đen có dễ bám lông vải màu sáng khi giặt không?",
        answer:
          "Lộn mặt trái khi giặt riêng nhóm đồ tối màu ở nước mát giúp mặt ngoài giữ mịn và sạch bụi vải.",
      },
    ],
    wishlistCount: 279,
    salesRank: 90,
    createdAt: "2026-11-28T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["co-ban-hang-ngay", "chay-bo-tap-luyen"],
  },

  // 91. Quần Jogger Nỉ chân cua 320gsm Túi khóa kéo Xám chì
  {
    id: "prod-hn-jt-xamchi-zip",
    slug: "quan-jogger-ni-chan-cua-320gsm-tui-khoa-keo-xam-chi",
    name: "Quần Jogger Nỉ chân cua 320gsm Túi khóa kéo Xám chì",
    shortName: "Quần Jogger Nỉ Túi khóa Xám chì",
    categorySlug: "jogger-terry",
    categoryName: "Jogger Nỉ chân cua",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 379000,
    image: "img:apparel/hn-jt-xamchi-1",
    gallery: [
      "img:apparel/hn-jt-xamchi-1",
      "img:apparel/hn-jt-xamchi-2",
      "img:apparel/hn-jt-xamchi-3",
    ],
    colors: [
      {
        code: "xamchi",
        name: "Xám chì",
        hex: "#43484e",
        image: "img:apparel/hn-jt-xamchi-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JT91",
      [
        {
          code: "xamchi",
          name: "Xám chì",
          hex: "#43484e",
          image: "img:apparel/hn-jt-xamchi-1",
        },
      ],
      ALL_SIZES,
      379000,
      {
        xamchi: {
          S: 13,
          M: 26,
          L: 29,
          XL: 15,
          "2XL": 0,
        },
      }
    ),
    fabric: "82% Cotton French Terry 320gsm, 18% Polyester giữ form",
    gsm: 320,
    fit: "Slim tapered có hai túi khóa kéo kim loại an toàn",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Kéo kín cả hai khóa túi và lộn trái trước khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi kẹp cạp quần nơi thoáng gió, không sấy nóng.",
    ],
    highlights: [
      "Hai túi hông tích hợp khóa kéo kim loại trơn bền giữ chắc điện thoại, ví khi chạy xe hoặc di chuyển.",
      "Màu xám chì melange dày dặn 320gsm lịch sự hơn quần nỉ xám nhạt truyền thống.",
    ],
    description:
      "Quần jogger nỉ chân cua túi khóa kéo màu xám chì của Dệt Kim Hà Nội giải quyết hoàn toàn nỗi lo rơi điện thoại, chìa khóa khi ngồi xe máy hay tập luyện. Vải dệt từ 82% cotton French Terry và 18% polyester định lượng 320gsm cho độ dày đứng ống, mặt trong dệt vòng thoáng khí không rụng lông và giữ phom gối tốt. Phom Slim tapered thu gọn đều từ đùi xuống cổ chân kết hợp bo gấu bản 5 cm dày dặn tạo nét gọn gàng khi phối cùng giày thể thao hoặc giày lười. Hai túi trước khóa kéo kim loại chắc chắn đi kèm một túi sau tiện dụng. Kéo kín khóa túi, lộn trái khi giặt nước mát dưới 30 độ C và phơi râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: JOGGER_SIZE_CHART,
    isNew: true,
    material: "french-terry",
    materialLabel: MATERIAL_LABELS["french-terry"],
    fitType: "slim",
    occasion: ["hang-ngay", "du-lich", "the-thao"],
    sport: ["di-bo", "gym"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-polo-detkim", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 165,
        weightKg: 53,
        measurements: "Eo 65 · Mông 91 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Khóa kéo túi kim loại có bị cọ xước điện thoại khi đút vào không?",
        answer:
          "Miệng túi may nẹp che răng khóa phía trong giúp bảo vệ màn hình điện thoại và tạo độ êm cho tay.",
      },
    ],
    wishlistCount: 215,
    salesRank: 91,
    createdAt: "2026-11-29T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["co-ban-hang-ngay", "chay-bo-tap-luyen"],
  },

  // 92. Quần Jogger Nỉ chân cua 320gsm nữ Xám đá, Kem xám và Tím nhạt
  {
    id: "prod-hn-jt-nu-sacmau",
    slug: "quan-jogger-ni-chan-cua-320gsm-nu-xam-da-kem-tim",
    name: "Quần Jogger Nỉ chân cua 320gsm nữ Xám đá, Kem xám và Tím nhạt",
    shortName: "Quần Jogger Nỉ nữ 320gsm",
    categorySlug: "jogger-terry",
    categoryName: "Jogger Nỉ chân cua",
    shopId: "shop-ha-noi",
    gender: "nu",
    price: 349000,
    image: "img:apparel/hn-jt-nu-xamda",
    gallery: [
      "img:apparel/hn-jt-nu-xamda",
      "img:apparel/hn-jt-nu-kemxam",
      "img:apparel/hn-jt-nu-tim",
    ],
    colors: [
      {
        code: "xamda",
        name: "Xám đá",
        hex: "#6f757b",
        image: "img:apparel/hn-jt-nu-xamda",
      },
      {
        code: "kemxam",
        name: "Kem xám",
        hex: "#e1ded8",
        image: "img:apparel/hn-jt-nu-kemxam",
      },
      {
        code: "timnhat",
        name: "Tím oải hương",
        hex: "#9b82cc",
        image: "img:apparel/hn-jt-nu-tim",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JT92",
      [
        {
          code: "xamda",
          name: "Xám đá",
          hex: "#6f757b",
          image: "img:apparel/hn-jt-nu-xamda",
        },
        {
          code: "kemxam",
          name: "Kem xám",
          hex: "#e1ded8",
          image: "img:apparel/hn-jt-nu-kemxam",
        },
        {
          code: "timnhat",
          name: "Tím oải hương",
          hex: "#9b82cc",
          image: "img:apparel/hn-jt-nu-tim",
        },
      ],
      ALL_SIZES,
      349000,
      {
        xamda: {
          S: 17,
          M: 26,
          L: 18,
          XL: 8,
          "2XL": 2,
        },
        kemxam: {
          S: 15,
          M: 23,
          L: 17,
          XL: 7,
          "2XL": 3,
        },
        timnhat: {
          S: 14,
          M: 21,
          L: 15,
          XL: 6,
          "2XL": 0,
        },
      }
    ),
    fabric: "82% Cotton French Terry 320gsm, 18% Polyester giữ form",
    gsm: 320,
    fit: "Regular tapered nữ cạp cao tôn eo",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước mát dưới 30 độ C, tách riêng bản màu kem xám khỏi đồ tối màu.",
      "Phơi kẹp cạp quần nơi thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Rập nữ cạp cao ngang rốn giúp kéo dài tỷ lệ đôi chân, ống suông gọn thanh thoát.",
      "Ba tông màu trẻ trung xám đá, kem xám và tím oải hương cho đi dạo, tập nhẹ hay mặc nhà.",
    ],
    description:
      "Quần jogger nỉ chân cua nữ 320gsm của Dệt Kim Hà Nội thiết kế cạp chun cao ngang rốn êm bụng, tạo dáng gọn eo và kéo dài tỷ lệ chân khi phối cùng áo dệt kim hoặc áo thun ngắn gọn. Chất liệu 82% cotton French Terry và 18% polyester dệt vòng mặt trong thoáng khí, dày dặn đứng ống mà không gây hầm bí hay rụng lông. Hai túi sườn cắt vát tinh tế giữ gọn đồ dùng nhỏ, ba sắc thời trang xám đá, kem xám và tím oải hương mang lại sự tươi mới cho tủ đồ thu đông. Giặt máy nhẹ dưới 30 độ C, lộn trái khi phơi trong bóng râm và không dùng thuốc tẩy clo. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi. Cạp chun co giãn êm kèm dây rút trong giúp điều chỉnh vòng eo linh hoạt cho từng dáng người.",
    sizeChart: JOGGER_SIZE_CHART,
    isNew: true,
    material: "french-terry",
    materialLabel: MATERIAL_LABELS["french-terry"],
    fitType: "regular",
    occasion: ["hang-ngay", "mac-nha", "du-lich", "the-thao"],
    sport: ["di-bo", "gym"],
    fabricFeatures: ["giu-form", "tham-hut", "thoang-khi"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-hn-pk-beyenmach-kem", "prod-hn-pk-viscose-trangkem"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần jogger nữ dài bao nhiêu ở kích cỡ S và M?",
        answer:
          "Chiều dài quần kích cỡ S là 94 cm và kích cỡ M là 96 cm, phù hợp nữ cao 1m58 đến 1m71.",
      },
    ],
    wishlistCount: 202,
    salesRank: 92,
    createdAt: "2026-11-30T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 93. Quần Jogger Vải kỹ thuật 190gsm Túi khóa kéo Đen và Xanh coban
  {
    id: "prod-hn-jk-zip-den-xanh",
    slug: "quan-jogger-vai-ky-thuat-190gsm-tui-khoa-keo-den-xanh",
    name: "Quần Jogger Vải kỹ thuật 190gsm Túi khóa kéo Đen và Xanh coban",
    shortName: "Quần Jogger Tech Khóa kéo",
    categorySlug: "jogger-tech",
    categoryName: "Jogger vải kỹ thuật",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 399000,
    originalPrice: 449000,
    image: "img:apparel/hn-jk-den-zip",
    gallery: [
      "img:apparel/hn-jk-den-zip",
      "img:apparel/hn-jk-xanhcoban",
      "img:apparel/hn-jk-xam-stride",
    ],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1c2024",
        image: "img:apparel/hn-jk-den-zip",
      },
      {
        code: "xanhcoban",
        name: "Xanh coban",
        hex: "#2858a8",
        image: "img:apparel/hn-jk-xanhcoban",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JK93",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1c2024",
          image: "img:apparel/hn-jk-den-zip",
        },
        {
          code: "xanhcoban",
          name: "Xanh coban",
          hex: "#2858a8",
          image: "img:apparel/hn-jk-xanhcoban",
        },
      ],
      ALL_SIZES,
      399000,
      {
        den: {
          S: 14,
          M: 28,
          L: 31,
          XL: 16,
          "2XL": 5,
        },
        xanhcoban: {
          S: 10,
          M: 19,
          L: 21,
          XL: 11,
          "2XL": 3,
        },
      }
    ),
    fabric: "86% Nylon dệt thoi trượt nước nhẹ, 14% Spandex co giãn 4 chiều",
    gsm: 190,
    fit: "Slim tapered gọn gàng, hai túi khóa kéo chìm",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Kéo kín khóa túi trước khi giặt nước lạnh chế độ nhẹ, không dùng nước xả vải.",
      "Phơi gió nơi râm mát, không là trực tiếp nhiệt cao.",
    ],
    highlights: [
      "Vải Nylon Tech 190gsm bề mặt lì êm không phát tiếng sột soạt, trượt nước mưa phùn nhẹ.",
      "Co giãn 4 chiều linh hoạt cho chạy bộ sáng, đạp xe đi làm hay bay đường dài công tác.",
    ],
    description:
      "Quần jogger vải kỹ thuật 190gsm của Dệt Kim Hà Nội được hoàn thiện từ 86% nylon dệt thoi bề mặt mờ pha 14% spandex co giãn 4 chiều, đem lại sự gọn gàng như quần tây thể thao nhưng thoải mái trọn ngày di chuyển. Bề mặt xử lý trượt nước nhẹ giúp hạn chế bám bụi bẩn và khô nhanh khi gặp mưa phùn. Thiết kế hai túi hông khóa kéo chìm an toàn cho điện thoại và hộ chiếu, bo gấu gọn cổ chân không bị xô lệch khi đạp xe hay leo cầu thang. Có hai phiên bản đen tuyền lịch lãm và xanh coban thể thao nổi bật. Kéo kín khóa túi, giặt nước lạnh không dùng nước xả và phơi gió râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: JOGGER_SIZE_CHART,
    material: "nylon-tech",
    materialLabel: MATERIAL_LABELS["nylon-tech"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich", "the-thao"],
    sport: ["di-bo", "dap-xe", "chay-bo"],
    fabricFeatures: ["co-gian-4-chieu", "truot-nuoc", "it-nhan", "nhanh-kho"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-polo-detkim", "prod-tat-cothap"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 73,
        measurements: "Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần Nylon Tech 190gsm có mặc đi công tác máy bay đường dài thoải mái không?",
        answer:
          "Vải co giãn 4 chiều không nhăn nhàu khi ngồi nhiều giờ và có túi khóa kéo giữ giấy tờ rất an toàn.",
      },
    ],
    wishlistCount: 236,
    salesRank: 93,
    createdAt: "2026-12-01T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["cong-so-gon-gang", "chay-bo-tap-luyen"],
  },

  // 94. Combo 3 đôi Tất Cotton gân cổ trung Công sở Xám, Xanh và Sọc
  {
    id: "prod-hn-tt-cotrung-combo3",
    slug: "combo-3-doi-tat-cotton-gan-co-trung-xam-xanh-soc",
    name: "Combo 3 đôi Tất Cotton gân cổ trung Công sở Xám, Xanh và Sọc",
    shortName: "Combo 3 Tất cổ trung Công sở",
    categorySlug: "tat-co-trung",
    categoryName: "Tất cổ trung công sở",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 99000,
    image: "img:apparel/hn-tt-3mau",
    gallery: ["img:apparel/hn-tt-3mau", "img:apparel/hn-tt-soctrangden", "img:apparel/hn-tt-xamda"],
    colors: [
      {
        code: "combo-xamxanh",
        name: "Combo Xám / Xanh than / Xanh",
        hex: "#2f476b",
        image: "img:apparel/hn-tt-3mau",
      },
      {
        code: "combo-soc",
        name: "Combo Sọc trắng đen & Xám đá",
        hex: "#5a626a",
        image: "img:apparel/hn-tt-soctrangden",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT94",
      [
        {
          code: "combo-xamxanh",
          name: "Combo Xám / Xanh than / Xanh",
          hex: "#2f476b",
          image: "img:apparel/hn-tt-3mau",
        },
        {
          code: "combo-soc",
          name: "Combo Sọc trắng đen & Xám đá",
          hex: "#5a626a",
          image: "img:apparel/hn-tt-soctrangden",
        },
      ],
      ["M", "L"],
      99000,
      {
        "combo-xamxanh": {
          M: 52,
          L: 46,
        },
        "combo-soc": {
          M: 38,
          L: 34,
        },
      }
    ),
    fabric: "80% Cotton chải kỹ, 17% Polyamide, 3% Elastane",
    gsm: 210,
    fit: "Cổ trung 16 cm dệt gân ôm êm không tụt gót",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nước mát dưới 40 độ C, lộn mặt trái để hạn chế bám xơ vải.",
      "Phơi nơi thoáng gió và tránh sấy nhiệt cao để giữ độ đàn hồi cổ tất.",
    ],
    highlights: [
      "Nối mũi tất liền mạch thủ công không tạo đường gờ cấn đầu ngón chân khi đi giày da.",
      "Áp dụng chính sách bù lẻ 1 chiếc tất thất lạc độc quyền của Dệt Kim Hà Nội.",
    ],
    description:
      "Bộ 3 đôi tất cổ trung 16 cm của Dệt Kim Hà Nội được dệt từ 80% cotton chải kỹ thoáng khí, 17% polyamide tăng độ bền mài mòn và 3% elastane giữ cổ tất ôm chắc mà không hằn bắp chân. Mũi tất nối liền mạch giúp ngón chân thoải mái suốt 10 giờ mang giày tây, giày lười hay sneaker; đệm gót dệt dày thêm 20% kéo dài tuổi thọ tại vị trí chịu ma sát cao. Khách hàng có thể chọn bộ 3 màu trơn xám, xanh than, xanh coban hoặc bộ sọc trắng đen kết hợp xám đá theo cỡ chân M (38-41) và L (42-45). Giặt nước mát dưới 40 độ C và phơi nơi râm gió. Áp dụng đổi trả 7 ngày kèm chính sách bù lẻ chiếc tất thất lạc. Mỗi hộp đóng gói gọn gàng thích hợp làm quà tặng thiết thực hoặc dự trữ cho những chuyến công tác dài ngày.",
    sizeChart: SOCK_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "khang-mui", "giu-form"],
    pattern: "gan",
    badges: ["ban-chay"],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-tat-cotrung", "prod-jogger-tech"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      { gender: "nam", heightCm: 175, weightKg: 70, measurements: "Cỡ giày 42", wearingSize: "L" },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Cỡ M và cỡ L tương ứng với cỡ giày bao nhiêu?",
        answer:
          "Cỡ M phù hợp cỡ giày 38 đến 41 (bàn chân 24-26 cm) và cỡ L phù hợp cỡ giày 42 đến 45 (bàn chân 26,5-29 cm).",
      },
    ],
    wishlistCount: 261,
    salesRank: 94,
    createdAt: "2026-12-02T11:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["co-ban-hang-ngay", "cong-so-gon-gang"],
  },

  // 95. Combo 5 đôi Tất Dệt kim dày Thu đông cổ trung Xanh xám và Kem nâu
  {
    id: "prod-hn-tt-cotrung-thudong",
    slug: "combo-5-doi-tat-det-kim-day-thu-dong-co-trung-xanh-xam-kem",
    name: "Combo 5 đôi Tất Dệt kim dày Thu đông cổ trung Xanh xám và Kem nâu",
    shortName: "Combo 5 Tất dày Thu đông",
    categorySlug: "tat-co-trung",
    categoryName: "Tất cổ trung công sở",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 159000,
    originalPrice: 199000,
    image: "img:apparel/hn-tt-day-xanhxam-1",
    gallery: [
      "img:apparel/hn-tt-day-xanhxam-1",
      "img:apparel/hn-tt-day-kemnau",
      "img:apparel/hn-tt-day-xanhxam-2",
    ],
    colors: [
      {
        code: "xanhxam",
        name: "Bộ 5 tông Xanh ngọc / Xám / Navy",
        hex: "#3d6b7c",
        image: "img:apparel/hn-tt-day-xanhxam-1",
      },
      {
        code: "kemnau",
        name: "Bộ 5 tông Kem / Nâu sọc ấm",
        hex: "#8c7a66",
        image: "img:apparel/hn-tt-day-kemnau",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT95",
      [
        {
          code: "xanhxam",
          name: "Bộ 5 tông Xanh ngọc / Xám / Navy",
          hex: "#3d6b7c",
          image: "img:apparel/hn-tt-day-xanhxam-1",
        },
        {
          code: "kemnau",
          name: "Bộ 5 tông Kem / Nâu sọc ấm",
          hex: "#8c7a66",
          image: "img:apparel/hn-tt-day-kemnau",
        },
      ],
      ["M", "L"],
      159000,
      {
        xanhxam: {
          M: 40,
          L: 36,
        },
        kemnau: {
          M: 32,
          L: 28,
        },
      }
    ),
    fabric: "78% Cotton chải kỹ dệt xù giữ ấm, 19% Polyamide, 3% Elastane",
    gsm: 270,
    fit: "Cổ trung 18 cm dệt gân dày ấm mùa lạnh",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Lộn mặt trái khi giặt máy nước mát dưới 30 độ C trong túi giặt lưới.",
      "Phơi ngang nơi thoáng gió để sợi dệt dày không bị giãn cổ tất.",
    ],
    highlights: [
      "Định lượng dệt dày 270gsm giữ ấm lòng bàn chân hiệu quả cho mùa đông và du lịch vùng cao.",
      "Cổ gân đàn hồi tốt kết hợp mũi tất nối liền êm ái khi đi giày boot hoặc sneaker cổ cao.",
    ],
    description:
      "Bộ 5 đôi tất dệt kim dày thu đông của Dệt Kim Hà Nội được thiết kế riêng cho những ngày lạnh sâu miền Bắc hoặc các chuyến dã ngoại vùng núi cao. Thành phần 78% cotton chải kỹ dệt xù giữ nhiệt, 19% polyamide bền ma sát và 3% elastane ở định lượng 270gsm giúp giữ ấm bàn chân mà vẫn thấm hút mồ hôi tốt, không gây bí ẩm trong giày boot. Chiều cao cổ 18 cm ôm ấm mắt cá chân, mũi tất nối liền mạch không cộm đầu ngón chân. Có hai bộ 5 đôi tông xanh xám mát mắt và tông kem nâu cổ điển theo kích cỡ M (38-41) và L (42-45). Lộn trái giặt nước mát dưới 30 độ C và phơi nơi thoáng gió. Hỗ trợ đổi trả 7 ngày cùng chính sách bù lẻ chiếc thất lạc.",
    sizeChart: SOCK_SIZE_CHART,
    isNew: true,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["hang-ngay", "du-lich", "mac-nha"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "giu-form", "khang-mui"],
    pattern: "gan",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-hn-pk-beyenmach-kem", "prod-jogger-terry"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      { gender: "nu", heightCm: 163, weightKg: 51, measurements: "Cỡ giày 39", wearingSize: "M" },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Tất dệt dày 270gsm mang với giày sneaker thường ngày có bị chật không?",
        answer:
          "Tất dày hơn tất công sở khoảng 1,5 mm, vừa đẹp với sneaker, giày chạy bộ hoặc giày boot; giày tây ôm sát nên chọn dòng tất cổ trung 210gsm.",
      },
    ],
    wishlistCount: 249,
    salesRank: 95,
    createdAt: "2026-12-03T11:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["co-ban-hang-ngay"],
  },

  // 96. Combo 4 đôi Tất Thể thao đệm gót cổ thấp Đen than, Đỏ đô và Trắng
  {
    id: "prod-hn-tt-cothap-thethao",
    slug: "combo-4-doi-tat-the-thao-dem-got-co-thap-den-do-trang",
    name: "Combo 4 đôi Tất Thể thao đệm gót cổ thấp Đen than, Đỏ đô và Trắng",
    shortName: "Combo 4 Tất Thể thao đệm gót",
    categorySlug: "tat-the-thao",
    categoryName: "Tất thể thao cổ thấp",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 119000,
    originalPrice: 149000,
    image: "img:apparel/hn-tt-sport-den",
    gallery: [
      "img:apparel/hn-tt-sport-den",
      "img:apparel/hn-tt-sport-do",
      "img:apparel/hn-tt-sport-trang",
    ],
    colors: [
      {
        code: "denthan",
        name: "Đen than",
        hex: "#23272b",
        image: "img:apparel/hn-tt-sport-den",
      },
      {
        code: "dodo",
        name: "Đỏ đô",
        hex: "#b82330",
        image: "img:apparel/hn-tt-sport-do",
      },
      {
        code: "trang",
        name: "Trắng sáng",
        hex: "#f2f4f5",
        image: "img:apparel/hn-tt-sport-trang",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT96",
      [
        {
          code: "denthan",
          name: "Đen than",
          hex: "#23272b",
          image: "img:apparel/hn-tt-sport-den",
        },
        {
          code: "dodo",
          name: "Đỏ đô",
          hex: "#b82330",
          image: "img:apparel/hn-tt-sport-do",
        },
        {
          code: "trang",
          name: "Trắng sáng",
          hex: "#f2f4f5",
          image: "img:apparel/hn-tt-sport-trang",
        },
      ],
      ["M", "L"],
      119000,
      {
        denthan: {
          M: 44,
          L: 48,
        },
        dodo: {
          M: 28,
          L: 25,
        },
        trang: {
          M: 40,
          L: 37,
        },
      }
    ),
    fabric: "72% Cotton thấm hút, 23% Polyester thoát ẩm nhanh, 5% Elastane",
    gsm: 195,
    fit: "Cổ thấp có gờ đệm gót chống phồng rộp và đai nén vòm chân",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nước lạnh sau buổi tập, tránh dùng nước xả làm giảm khả năng thoát ẩm.",
      "Phơi gió nơi thoáng mát, không sấy nhiệt cao.",
    ],
    highlights: [
      "Gờ đệm sau cổ gót cao 1,5 cm chống cọ xát mép giày thể thao và ngăn tụt tất khi chạy nhanh.",
      "Đai nén đàn hồi giữa lòng bàn chân giúp cố định tất không xô lệch trong giày.",
    ],
    description:
      "Bộ 4 đôi tất thể thao đệm gót cổ thấp của Dệt Kim Hà Nội thiết kế cho chạy bộ, tập gym, cầu lông và đi bộ đường dài. Thành phần 72% cotton thấm hút, 23% polyester đẩy ẩm nhanh và 5% elastane ở định lượng 195gsm kết hợp vùng dệt lưới thoáng khí trên mu bàn chân giúp giảm hầm bí rõ rệt. Phần gót và mũi chân dệt đệm xù êm chống phồng rộp, gờ chắn sau gót cao 1,5 cm bảo vệ gân cổ chân khỏi mép giày cứng. Có ba màu đơn sắc tiện lợi gồm đen than, đỏ đô và trắng sáng với hai kích cỡ M (38-41) và L (42-45). Giặt nước lạnh không nước xả và phơi nơi thoáng gió. Hỗ trợ đổi trả 7 ngày kèm bù lẻ chiếc thất lạc.",
    sizeChart: SOCK_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "athletic",
    occasion: ["the-thao", "hang-ngay"],
    sport: ["chay-bo", "gym", "cau-long", "dap-xe"],
    fabricFeatures: ["thoang-khi", "tham-hut", "nhanh-kho", "khang-mui"],
    pattern: "det-lo",
    badges: ["ban-chay"],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-tat-cothap", "prod-jogger-tech"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      { gender: "nam", heightCm: 175, weightKg: 70, measurements: "Cỡ giày 42", wearingSize: "L" },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Đệm gót tất thể thao có dày gây trượt chân trong giày chạy không?",
        answer:
          "Bề mặt lòng bàn chân dệt gân bám kết hợp đai nén giữa vòm giúp tất ôm sát bàn chân và không trượt khi bứt tốc.",
      },
    ],
    wishlistCount: 234,
    salesRank: 96,
    createdAt: "2026-12-04T11:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["chay-bo-tap-luyen"],
  },

  // 74. Áo Sơ mi Công sở Sợi tre pha Cotton 165gsm Trắng tinh và Đỏ rượu
  {
    id: "prod-dn-pl-somi-tre-trang-do",
    slug: "ao-so-mi-cong-so-soi-tre-pha-cotton-trang-do-ruou",
    name: "Áo Sơ mi Công sở Sợi tre pha Cotton 165gsm Trắng tinh và Đỏ rượu",
    shortName: "Áo Sơ mi Sợi tre Trắng Đỏ",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 359000,
    originalPrice: 419000,
    image: "img:apparel/dn-somi-trang-1",
    gallery: [
      "img:apparel/dn-somi-trang-1",
      "img:apparel/dn-somi-trang-2",
      "img:apparel/dn-somi-doruou",
    ],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f4f6f7",
        image: "img:apparel/dn-somi-trang-1",
      },
      {
        code: "doruou",
        name: "Đỏ rượu vang",
        hex: "#7d222e",
        image: "img:apparel/dn-somi-doruou",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL74",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f4f6f7",
          image: "img:apparel/dn-somi-trang-1",
        },
        {
          code: "doruou",
          name: "Đỏ rượu vang",
          hex: "#7d222e",
          image: "img:apparel/dn-somi-doruou",
        },
      ],
      ALL_SIZES,
      359000,
      {
        trang: {
          S: 14,
          M: 29,
          L: 33,
          XL: 17,
          "2XL": 4,
        },
        doruou: {
          S: 10,
          M: 21,
          L: 24,
          XL: 12,
          "2XL": 2,
        },
      }
    ),
    fabric: "50% Sợi tre tự nhiên (Bamboo), 47% Cotton chải kỹ, 3% Spandex",
    gsm: 165,
    fit: "Tailored regular công sở gọn vai ít nhăn",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cài cúc áo và lộn trái khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Treo ngay lên móc vai bản rộng sau khi giặt để áo tự phẳng, chỉ cần là hơi nhẹ.",
    ],
    highlights: [
      "Sợi tre Bamboo pha cotton giúp áo mát nhẹ, hạn chế mùi và giảm nhăn rõ rệt khi ngồi văn phòng.",
      "Cổ sơ mi ép dựng chống gãy nếp, đường may sườn hai kim sắc nét.",
    ],
    description:
      "Áo sơ mi dài tay công sở sợi tre pha cotton của Sợi Tự Nhiên Đà Nẵng mang đến cảm giác mát nhẹ và phẳng phiu suốt ngày làm việc. Thành phần gồm 50% sợi tre Bamboo tự nhiên, 47% cotton chải kỹ và 3% spandex co giãn nhẹ ở định lượng 165gsm giúp thấm hút mồ hôi nhanh, hạn chế bám mùi và ít nhàu khi di chuyển bằng xe máy hay đi công tác. Cổ áo ép dựng hai lớp giữ đứng phom ngay cả khi không đeo cà vạt, hàng cúc mịn đồng màu chắc chắn. Hai lựa chọn trắng tinh thanh lịch và đỏ rượu vang lịch lãm phối ăn ý với quần tây tối màu hoặc quần kaki be. Giặt nhẹ dưới 30 độ C, treo móc vai bản rộng khi phơi và là hơi mức nhiệt vừa. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: [],
    fabricFeatures: ["it-nhan", "khang-mui", "thoang-khi", "tham-hut"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-dolot-brief", "prod-polo-kem"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 73,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo sơ mi sợi tre có cần ủi kỹ sau mỗi lần giặt không?",
        answer:
          "Tỷ lệ 50% sợi tre giúp giảm nhăn rõ rệt; chỉ cần giũ mạnh và phơi ngay trên móc vai rộng là áo phẳng gọn.",
      },
    ],
    wishlistCount: 238,
    salesRank: 74,
    createdAt: "2026-12-03T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang", "soi-xanh-nexus"],
  },

  // 75. Áo Sơ mi Công sở Cotton thoáng khí 160gsm Xanh nhạt và Hồng đất
  {
    id: "prod-dn-pl-somi-xanh-hong",
    slug: "ao-so-mi-cong-so-cotton-thoang-khi-xanh-nhat-hong-dat",
    name: "Áo Sơ mi Công sở Cotton thoáng khí 160gsm Xanh nhạt và Hồng đất",
    shortName: "Áo Sơ mi Công sở Xanh Hồng",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 349000,
    image: "img:apparel/dn-somi-xanhnhat-1",
    gallery: [
      "img:apparel/dn-somi-xanhnhat-1",
      "img:apparel/dn-somi-hongdat",
      "img:apparel/dn-somi-xanhnhat-2",
    ],
    colors: [
      {
        code: "xanhnhat",
        name: "Xanh dương nhạt",
        hex: "#8aa8d6",
        image: "img:apparel/dn-somi-xanhnhat-1",
      },
      {
        code: "hongdat",
        name: "Hồng đất nhạt",
        hex: "#c7a4a7",
        image: "img:apparel/dn-somi-hongdat",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL75",
      [
        {
          code: "xanhnhat",
          name: "Xanh dương nhạt",
          hex: "#8aa8d6",
          image: "img:apparel/dn-somi-xanhnhat-1",
        },
        {
          code: "hongdat",
          name: "Hồng đất nhạt",
          hex: "#c7a4a7",
          image: "img:apparel/dn-somi-hongdat",
        },
      ],
      ALL_SIZES,
      349000,
      {
        xanhnhat: {
          S: 13,
          M: 26,
          L: 30,
          XL: 15,
          "2XL": 3,
        },
        hongdat: {
          S: 10,
          M: 20,
          L: 22,
          XL: 11,
          "2XL": 0,
        },
      }
    ),
    fabric: "60% Cotton chải kỹ dệt Poplin, 37% Sợi tre Bamboo, 3% Spandex",
    gsm: 160,
    fit: "Regular fit công sở sáng da dễ phối",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước mát dưới 30 độ C, tách riêng nhóm màu sáng và cài kín cúc.",
      "Phơi trên móc vai bản rộng nơi thoáng gió, là hơi ở nhiệt độ dưới 150 độ C.",
    ],
    highlights: [
      "Vải dệt Poplin thoáng khí 160gsm nhẹ mát, mặt vải lì mịn ít nhăn cho ngày làm việc dài.",
      "Hai tông màu sáng nhã nhặn xanh dương nhạt và hồng đất nhạt tạo diện mạo tươi mới.",
    ],
    description:
      "Áo sơ mi công sở dài tay dệt Poplin hai sắc xanh dương nhạt và hồng đất nhạt của Sợi Tự Nhiên Đà Nẵng mang lại sự thoải mái vượt trội cho khí hậu nóng ẩm. Sự kết hợp 60% cotton chải kỹ, 37% sợi tre Bamboo và 3% spandex ở định lượng 160gsm giúp bề mặt vải mịn nhẹ, thoát hơi nhanh và co giãn vừa phải ở lưng vai khi vươn tay hay lái xe. Vạt áo bầu nhẹ đẹp mắt khi sơ vin với quần âu hoặc thả ngoài gọn gàng trong ngày làm việc thứ Sáu. Đường may 18 mũi mỗi inch sắc nét, măng sét cổ tay cứng cáp dễ xắn gọn lên khuỷu tay. Giặt nước mát dưới 30 độ C, treo móc vai rộng và tránh thuốc tẩy clo. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: [],
    fabricFeatures: ["thoang-khi", "it-nhan", "tham-hut", "khang-mui"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-dn-pl-somi-tre-trang-do", "prod-polo-xanhda"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Màu hồng đất nhạt có kén tông da nam giới không?",
        answer:
          "Sắc hồng đất pha tông xám trầm nhẹ rất dịu mắt, dễ phối cùng quần tây xám chì, xanh than hoặc nâu đất.",
      },
    ],
    wishlistCount: 184,
    salesRank: 75,
    createdAt: "2026-12-04T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 76. Áo Sơ mi Linen pha Cotton 175gsm Trắng sáng và Xám tro
  {
    id: "prod-dn-pl-somi-lanh-trang",
    slug: "ao-so-mi-linen-pha-cotton-175gsm-trang-sang-xam-tro",
    name: "Áo Sơ mi Linen pha Cotton 175gsm Trắng sáng và Xám tro",
    shortName: "Áo Sơ mi Linen Trắng Xám",
    categorySlug: "polo-pique",
    categoryName: "Polo Pique mắt chim",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 339000,
    image: "img:apparel/dn-somi-lanh-trang",
    gallery: ["img:apparel/dn-somi-lanh-trang", "img:apparel/dn-somi-ngantay-xam"],
    colors: [
      {
        code: "trang",
        name: "Trắng sáng dài tay",
        hex: "#f2f4f5",
        image: "img:apparel/dn-somi-lanh-trang",
      },
      {
        code: "xamtro",
        name: "Xám tro ngắn tay",
        hex: "#8e9296",
        image: "img:apparel/dn-somi-ngantay-xam",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-PL76",
      [
        {
          code: "trang",
          name: "Trắng sáng dài tay",
          hex: "#f2f4f5",
          image: "img:apparel/dn-somi-lanh-trang",
        },
        {
          code: "xamtro",
          name: "Xám tro ngắn tay",
          hex: "#8e9296",
          image: "img:apparel/dn-somi-ngantay-xam",
        },
      ],
      ALL_SIZES,
      339000,
      {
        trang: {
          S: 14,
          M: 27,
          L: 31,
          XL: 16,
          "2XL": 4,
        },
        xamtro: {
          S: 11,
          M: 22,
          L: 25,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 175,
    fit: "Regular fit thoáng mát công sở và du lịch",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh dưới 30 độ C và giũ phẳng ngay sau khi kết thúc chu trình giặt.",
      "Là hơi nước khi vải còn hơi ẩm để sợi lanh mềm đẹp tự nhiên.",
    ],
    highlights: [
      "Chất lanh pha cotton 175gsm giặt mềm enzyme tạo cảm giác thoáng mát rõ rệt ngày nắng nóng.",
      "Có hai phiên bản trắng sáng dài tay lịch lãm và xám tro ngắn tay năng động.",
    ],
    description:
      "Áo sơ mi sợi lanh pha bông của Sợi Tự Nhiên Đà Nẵng mang đến giải pháp mặc mát mà vẫn chỉn chu cho những ngày hè nóng trên 35 độ. Vải dệt từ 55% sợi lanh tự nhiên và 45% cotton chải kỹ ở định lượng 175gsm cho độ thoáng khí cao, hút ẩm tức thì và giảm độ nhăn cứng so với vải lanh thuần. Phiên bản màu trắng sáng dài tay thích hợp cho môi trường công sở năng động hoặc tiệc nhẹ ven biển, trong khi phiên bản xám tro ngắn tay phối túi ngực mang nét gọn gàng cho ngày cuối tuần và đi du lịch. Khuyến nghị giặt nhẹ nước lạnh dưới 30 độ C, giũ phẳng trên móc và là hơi nhẹ khi vải còn ẩm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "regular",
    occasion: ["cong-so", "du-lich", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-short-linen", "prod-dn-sl-nam-bien"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 72,
        measurements: "Ngực 97 · Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo sơ mi lanh trắng 175gsm có bị trong suốt quá không?",
        answer:
          "Sợi lanh dệt pha 45% cotton chải kỹ ở định lượng 175gsm giúp mặt vải đanh kín vừa đủ, mặc gọn đẹp dưới ánh sáng tự nhiên.",
      },
    ],
    wishlistCount: 201,
    salesRank: 76,
    createdAt: "2026-12-05T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus", "cong-so-gon-gang"],
  },

  // 77. Quần Short Linen pha Cotton nam Du lịch 7 inch Be cát
  {
    id: "prod-dn-sl-nam-bien",
    slug: "quan-short-linen-pha-cotton-nam-du-lich-be-cat",
    name: "Quần Short Linen pha Cotton nam Du lịch 7 inch Be cát",
    shortName: "Quần Short Linen Du lịch Be",
    categorySlug: "short-linen",
    categoryName: "Short Linen pha Cotton",
    shopId: "shop-da-nang",
    gender: "nam",
    price: 279000,
    image: "img:apparel/dn-sl-nam-bien",
    gallery: ["img:apparel/dn-sl-nam-bien", "img:apparel/dn-sl-vailanh-be"],
    colors: [
      {
        code: "becat",
        name: "Be cát tự nhiên",
        hex: "#d1c1a8",
        image: "img:apparel/dn-sl-nam-bien",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-SL77",
      [
        {
          code: "becat",
          name: "Be cát tự nhiên",
          hex: "#d1c1a8",
          image: "img:apparel/dn-sl-nam-bien",
        },
      ],
      ALL_SIZES,
      279000,
      {
        becat: {
          S: 14,
          M: 29,
          L: 32,
          XL: 17,
          "2XL": 4,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 190,
    fit: "Relaxed 7 inch cạp chun dây rút thoải mái",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt nhẹ nước lạnh dưới 30 độ C, giũ phẳng và phơi kẹp cạp trong bóng râm.",
      "Là hơi khi vải còn ẩm nhẹ, không dùng chất tẩy clo.",
    ],
    highlights: [
      "Cạp chun mềm kết hợp dây rút cotton điều chỉnh eo linh hoạt, cực kỳ thoải mái khi đi biển hoặc đi chơi xa.",
      "Vân lanh mộc tự nhiên thoáng gió nhanh khô, nhẹ gọn dễ gấp trong hành lý.",
    ],
    description:
      "Quần short nam sợi lanh pha bông màu be cát tự nhiên của Sợi Tự Nhiên Đà Nẵng thiết kế cho những chuyến du lịch biển, dạo phố mùa hè và nghỉ dưỡng cuối tuần. Nền vải 55% sợi lanh tự nhiên kết hợp 45% cotton chải kỹ định lượng 190gsm đã qua giặt mềm enzyme sinh học giúp sợi vải chạm êm dịu ngay từ lần mặc đầu tiên, lưu thông gió tốt và hạn chế gãy nếp mạnh khi gấp trong va li. Cạp chun bản 4 cm phối dây rút cotton chắc chắn, hai túi hông sâu 18 cm và túi sau cài nút gọn gàng. Màu be cát tự nhiên dễ dàng kết hợp cùng áo sơ mi lanh trắng, áo polo xanh than hoặc áo thun cotton cơ bản. Giặt nước mát dưới 30 độ C và phơi râm. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: BOTTOM_SIZE_CHART,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "mac-nha"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-dn-pl-somi-lanh-trang", "prod-dn-linen-kem"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 175,
        weightKg: 69,
        measurements: "Eo 79 · Mông 94 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần short linen du lịch có thể mặc đi dạo biển và giặt tay nhanh khô không?",
        answer:
          "Vải lanh pha cotton 190gsm nhẹ và thoáng nên giặt tay vắt ráo phơi gió sẽ khô rất nhanh trong buổi tối.",
      },
    ],
    wishlistCount: 196,
    salesRank: 77,
    createdAt: "2026-12-06T10:00:00+07:00",
    shopSizeChart: "bottom",
    collectionSlugs: ["soi-xanh-nexus"],
  },

  // 78. Áo Linen pha Cotton nữ Dáng suông 185gsm Trắng ngà
  {
    id: "prod-dn-linen-dulich-nu",
    slug: "ao-linen-pha-cotton-nu-du-lich-185gsm-trang-nga",
    name: "Áo Linen pha Cotton nữ Dáng suông 185gsm Trắng ngà",
    shortName: "Áo Linen nữ Du lịch Trắng ngà",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 319000,
    image: "img:apparel/dn-linen-dulich-trang",
    gallery: ["img:apparel/dn-linen-dulich-trang", "img:apparel/dn-linen-socla-vai"],
    colors: [
      {
        code: "trangnga",
        name: "Trắng ngà mộc",
        hex: "#efede6",
        image: "img:apparel/dn-linen-dulich-trang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-AT78",
      [
        {
          code: "trangnga",
          name: "Trắng ngà mộc",
          hex: "#efede6",
          image: "img:apparel/dn-linen-dulich-trang",
        },
      ],
      ALL_SIZES,
      319000,
      {
        trangnga: {
          S: 19,
          M: 28,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
      }
    ),
    fabric: "55% Sợi lanh tự nhiên (Linen), 45% Cotton chải kỹ",
    gsm: 185,
    fit: "Relaxed suông nhẹ nữ thoáng mát mùa hè",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt máy chế độ nhẹ trong túi lưới với nước mát dưới 30 độ C.",
      "Giũ phẳng trước khi phơi trên móc nơi râm gió và là hơi khi vải còn ẩm nhẹ.",
    ],
    highlights: [
      "Phom dáng suông mềm phóng khoáng che nắng dịu nhẹ và tạo sự thông thoáng tối đa cho mùa hè.",
      "Vải lanh pha cotton 185gsm giặt mềm enzyme êm da, không gây ngứa rát.",
    ],
    description:
      "Áo nữ dáng suông sợi lanh pha bông màu trắng ngà mộc của Sợi Tự Nhiên Đà Nẵng mang vẻ thanh thoát, nhẹ nhàng cho những chuyến nghỉ dưỡng biển, dạo phố cuối tuần hay ngày làm việc sáng tạo. Thành phần 55% sợi lanh tự nhiên và 45% cotton chải kỹ định lượng 185gsm được xử lý giặt mềm sinh học nên rủ tự nhiên, thấm hút mồ hôi nhanh và không cứng ráp như lanh thô. Thiết kế thân suông thoáng mát kết hợp tay lỡ thanh lịch dễ phối cùng quần short linen, quần ống rộng hoặc chân váy dáng dài. Sắc trắng ngà tự nhiên không dùng chất tẩy huỳnh quang giữ màu bền dịu theo thời gian. Giặt nhẹ dưới 30 độ C trong túi lưới và là hơi khi vải còn ẩm nhẹ. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    isNew: true,
    material: "linen-cotton",
    materialLabel: MATERIAL_LABELS["linen-cotton"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["thoang-khi", "tham-hut", "it-nhan"],
    pattern: "tron",
    badges: ["moi"],
    isCombo: false,
    bundleIds: ["prod-dn-sl-nu-becat", "prod-dn-sl-nu-trangnga"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 164,
        weightKg: 52,
        measurements: "Ngực 83 · Eo 64 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo lanh dáng suông trắng ngà có cần mặc áo hai dây bên trong không?",
        answer:
          "Vải lanh pha cotton 185gsm có độ dày vừa phải, khuyến nghị kết hợp nội y màu da sáng để hoàn toàn tự tin dưới nắng.",
      },
    ],
    wishlistCount: 189,
    salesRank: 78,
    createdAt: "2026-12-07T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus"],
  },

  // 79. Áo thun dài tay nữ Sợi tre pha Cotton 205gsm Trắng ngà và Sọc xanh
  {
    id: "prod-dn-at-tre-daitay",
    slug: "ao-thun-dai-tay-nu-soi-tre-205gsm-trang-nga-soc-xanh",
    name: "Áo thun dài tay nữ Sợi tre pha Cotton 205gsm Trắng ngà và Sọc xanh",
    shortName: "Áo dài tay nữ Sợi tre 205gsm",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 249000,
    image: "img:apparel/dn-tre-daitay-trang",
    gallery: ["img:apparel/dn-tre-daitay-trang", "img:apparel/dn-tre-daitay-soc"],
    colors: [
      {
        code: "trangnga",
        name: "Trắng ngà dệt gân",
        hex: "#f1f0ec",
        image: "img:apparel/dn-tre-daitay-trang",
      },
      {
        code: "socxanh",
        name: "Sọc xanh trắng",
        hex: "#2864b4",
        image: "img:apparel/dn-tre-daitay-soc",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-AT79",
      [
        {
          code: "trangnga",
          name: "Trắng ngà dệt gân",
          hex: "#f1f0ec",
          image: "img:apparel/dn-tre-daitay-trang",
        },
        {
          code: "socxanh",
          name: "Sọc xanh trắng",
          hex: "#2864b4",
          image: "img:apparel/dn-tre-daitay-soc",
        },
      ],
      ALL_SIZES,
      249000,
      {
        trangnga: {
          S: 18,
          M: 27,
          L: 19,
          XL: 8,
          "2XL": 2,
        },
        socxanh: {
          S: 15,
          M: 23,
          L: 17,
          XL: 7,
          "2XL": 3,
        },
      }
    ),
    fabric: "65% Sợi tre tự nhiên (Bamboo), 30% Cotton chải kỹ, 5% Spandex",
    gsm: 205,
    fit: "Slim regular nữ ôm êm cánh tay",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ nhẹ dưới 30 độ C.",
      "Phơi ngang trên thanh phơi nơi râm gió để giữ dáng sợi tre.",
    ],
    highlights: [
      "Sợi tre Bamboo 65% kết hợp cotton chải kỹ mịn mát, phù hợp phòng điều hòa hoặc trời se lạnh.",
      "Hai lựa chọn trắng ngà dệt gân thanh lịch và sọc xanh trắng dệt sợi nhuộm sẵn trẻ trung.",
    ],
    description:
      "Áo thun dài tay nữ sợi tre pha cotton của Sợi Tự Nhiên Đà Nẵng mang đến sự êm dịu và thông thoáng cho những ngày giao mùa hoặc ngồi văn phòng máy lạnh cả ngày. Thành phần 65% sợi tre Bamboo tự nhiên, 30% cotton chải kỹ và 5% spandex ở định lượng 205gsm giúp thấm hút ẩm tốt, hạn chế mùi và co giãn linh hoạt ở khuỷu tay mà không bị chảy dão. Có hai phiên bản trắng ngà dệt gân mảnh gọn gàng và sọc xanh trắng tươi tắn, dễ phối cùng quần tây cạp cao, quần jean hay khoác ngoài blazer. Khuyến nghị dùng túi giặt lưới dưới 30 độ C, không tẩy clo và phơi ngang nơi thoáng gió. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "slim",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["khang-mui", "thoang-khi", "co-gian-4-chieu", "tham-hut"],
    pattern: "gan",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-dn-sl-nu-trangnga", "prod-dn-tre-at-naube"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 50,
        measurements: "Ngực 81 · Eo 63 · Mông 89 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo dài tay sợi tre 205gsm có chống nắng nhẹ khi đi ngoài trời không?",
        answer:
          "Vải dệt khít 205gsm che nắng dịu cho cánh tay và vẫn thoát hơi nóng tốt hơn áo chất liệu tổng hợp dày.",
      },
    ],
    wishlistCount: 171,
    salesRank: 79,
    createdAt: "2026-12-08T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus", "co-ban-hang-ngay"],
  },

  // 80. Áo ba lỗ nữ Sợi tre Bamboo 190gsm Mát nhẹ Trắng và Vàng nhạt
  {
    id: "prod-dn-at-tre-balonu",
    slug: "ao-ba-lo-nu-soi-tre-bamboo-190gsm-trang-vang-nhat",
    name: "Áo ba lỗ nữ Sợi tre Bamboo 190gsm Mát nhẹ Trắng và Vàng nhạt",
    shortName: "Áo ba lỗ nữ Sợi tre 190gsm",
    categorySlug: "cotton-compact",
    categoryName: "Cotton Compact 220gsm",
    shopId: "shop-da-nang",
    gender: "nu",
    price: 169000,
    image: "img:apparel/dn-tre-balo-trang",
    gallery: ["img:apparel/dn-tre-balo-trang", "img:apparel/dn-tre-balo-vang"],
    colors: [
      {
        code: "trang",
        name: "Trắng tinh",
        hex: "#f5f6f7",
        image: "img:apparel/dn-tre-balo-trang",
      },
      {
        code: "vangnhat",
        name: "Vàng nhạt",
        hex: "#ece59c",
        image: "img:apparel/dn-tre-balo-vang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "DN-AT80",
      [
        {
          code: "trang",
          name: "Trắng tinh",
          hex: "#f5f6f7",
          image: "img:apparel/dn-tre-balo-trang",
        },
        {
          code: "vangnhat",
          name: "Vàng nhạt",
          hex: "#ece59c",
          image: "img:apparel/dn-tre-balo-vang",
        },
      ],
      ALL_SIZES,
      169000,
      {
        trang: {
          S: 23,
          M: 31,
          L: 20,
          XL: 9,
          "2XL": 3,
        },
        vangnhat: {
          S: 17,
          M: 24,
          L: 16,
          XL: 7,
          "2XL": 0,
        },
      }
    ),
    fabric: "70% Sợi tre tự nhiên (Bamboo), 25% Cotton chải kỹ, 5% Spandex",
    gsm: 190,
    fit: "Regular slim nữ ôm nhẹ không hằn da",
    origin: "Đà Nẵng, Việt Nam",
    careGuide: [
      "Giặt trong túi lưới chế độ nhẹ dưới 30 độ C, tách riêng đồ trắng khỏi đồ đậm màu.",
      "Phơi ngang nơi thoáng mát để giữ độ đàn hồi phần dây vai.",
    ],
    highlights: [
      "Chứa 70% sợi tre Bamboo tự nhiên siêu mát, hạn chế mùi mồ hôi suốt ngày nắng nóng.",
      "Nhãn thông số ép nhiệt bên trong thân áo, không gắn tem vải gây ngứa gáy.",
    ],
    description:
      "Áo ba lỗ nữ sợi tre Bamboo của Sợi Tự Nhiên Đà Nẵng được thiết kế làm lớp áo mặc trong sơ mi lanh, áo khoác blazer hoặc mặc mát hằng ngày mùa hè. Thành phần 70% sợi tre tự nhiên, 25% cotton chải kỹ và 5% spandex ở định lượng 190gsm cho cảm giác mịn mát ngay khi chạm da, thấm hút mồ hôi nhanh và hạn chế mùi khó chịu. Đường viền cổ và nách may phẳng êm dịu, nhãn thông số ép nhiệt không gây ngứa. Hai tông sáng trắng tinh và vàng nhạt tươi mát dễ phối cùng quần short linen, quần jean hoặc chân váy mùa hè. Giặt túi lưới nước mát dưới 30 độ C, không dùng chất tẩy clo và phơi ngang nơi râm gió. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "bamboo",
    materialLabel: MATERIAL_LABELS["bamboo"],
    fitType: "slim",
    occasion: ["hang-ngay", "mac-nha", "du-lich"],
    sport: ["di-bo"],
    fabricFeatures: ["khang-mui", "thoang-khi", "tham-hut", "co-gian-4-chieu"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-dn-linen-kem", "prod-dn-sl-nu-becat"],
    returnEligible: true,
    slaText: "Giao nhanh 3h nội thành · Kho Đà Nẵng",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 163,
        weightKg: 51,
        measurements: "Ngực 82 · Eo 63 · Mông 90 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Áo ba lỗ sợi tre khác gì áo ba lỗ sợi Modal?",
        answer:
          "Sợi tre Bamboo có ưu điểm nổi bật về độ thoáng và hạn chế mùi tự nhiên trong thời tiết nóng ẩm, còn sợi Modal thiên về độ rủ mịn.",
      },
    ],
    wishlistCount: 166,
    salesRank: 80,
    createdAt: "2026-12-09T10:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["soi-xanh-nexus", "co-ban-hang-ngay"],
  },

  // 97. Quần Jogger Vải kỹ thuật 190gsm Công sở Xám ghi và Kaki rêu
  {
    id: "prod-hn-jk-xamghi-kakireu",
    slug: "quan-jogger-vai-ky-thuat-190gsm-cong-so-xam-ghi-kaki-reu",
    name: "Quần Jogger Vải kỹ thuật 190gsm Công sở Xám ghi và Kaki rêu",
    shortName: "Quần Tech Công sở Xám Kaki",
    categorySlug: "jogger-tech",
    categoryName: "Jogger vải kỹ thuật",
    shopId: "shop-ha-noi",
    gender: "nam",
    price: 399000,
    image: "img:apparel/hn-jk-xamghi",
    gallery: [
      "img:apparel/hn-jk-xamghi",
      "img:apparel/hn-jk-kakireu-1",
      "img:apparel/hn-jk-kakireu-2",
    ],
    colors: [
      {
        code: "xamghi",
        name: "Xám ghi công sở",
        hex: "#6f7276",
        image: "img:apparel/hn-jk-xamghi",
      },
      {
        code: "kakireu",
        name: "Kaki rêu",
        hex: "#8e886d",
        image: "img:apparel/hn-jk-kakireu-1",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JK97",
      [
        {
          code: "xamghi",
          name: "Xám ghi công sở",
          hex: "#6f7276",
          image: "img:apparel/hn-jk-xamghi",
        },
        {
          code: "kakireu",
          name: "Kaki rêu",
          hex: "#8e886d",
          image: "img:apparel/hn-jk-kakireu-1",
        },
      ],
      ALL_SIZES,
      399000,
      {
        xamghi: {
          S: 12,
          M: 25,
          L: 28,
          XL: 15,
          "2XL": 4,
        },
        kakireu: {
          S: 11,
          M: 22,
          L: 24,
          XL: 13,
          "2XL": 3,
        },
      }
    ),
    fabric: "86% Nylon dệt thoi trượt nước nhẹ, 14% Spandex co giãn 4 chiều",
    gsm: 190,
    fit: "Slim tapered ống gọn mắt cá như quần âu thể thao",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nước lạnh chế độ nhẹ, không dùng nước xả làm giảm tính trượt nước bề mặt.",
      "Phơi kẹp cạp quần nơi thoáng gió, vải tự phẳng gần như không cần ủi.",
    ],
    highlights: [
      "Dáng ống côn tinh tế không bo thun quá dày giúp mặc lịch sự trong môi trường công sở sáng tạo.",
      "Co giãn 4 chiều thoải mái khi lái xe, đi công tác dài ngày và chống nhăn vượt trội.",
    ],
    description:
      "Quần vải kỹ thuật dáng công sở hai tông xám ghi và kaki rêu của Dệt Kim Hà Nội kết hợp vẻ ngoài chỉn chu của quần kaki cùng sự co giãn linh hoạt của quần thể thao. Chất liệu 86% nylon dệt thoi bề mặt lì pha 14% spandex định lượng 190gsm cho khả năng co giãn 4 chiều, trượt nước mưa phùn nhẹ và không nhăn nhàu sau 8 tiếng ngồi văn phòng hay di chuyển bằng máy bay. Cạp quần có đỉa thắt lưng phối chun ẩn nhẹ hai bên hông, hai túi chéo sâu và hai túi sau cài cúc gọn gàng. Dễ kết hợp với áo polo dệt kim, áo sơ mi hoặc áo khoác bomber. Giặt nước lạnh không dùng nước xả và phơi râm. Hỗ trợ đổi trả miễn phí trong 7 ngày tận nơi.",
    sizeChart: JOGGER_SIZE_CHART,
    isNew: true,
    material: "nylon-tech",
    materialLabel: MATERIAL_LABELS["nylon-tech"],
    fitType: "slim",
    occasion: ["cong-so", "du-lich", "hang-ngay"],
    sport: ["di-bo", "dap-xe"],
    fabricFeatures: ["co-gian-4-chieu", "truot-nuoc", "it-nhan", "nhanh-kho"],
    pattern: "tron",
    badges: ["moi", "ban-chay"],
    isCombo: false,
    bundleIds: ["prod-polo-detkim", "prod-hn-pk-nam-xamchi"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 177,
        weightKg: 73,
        measurements: "Eo 81 · Mông 96 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần vải kỹ thuật dáng công sở có mặc kèm thắt lưng da được không?",
        answer:
          "Quần thiết kế đầy đủ đỉa cạp tiêu chuẩn 4 cm và khóa kéo truyền thống nên phối rất đẹp cùng thắt lưng da công sở.",
      },
    ],
    wishlistCount: 223,
    salesRank: 97,
    createdAt: "2026-12-05T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 98. Quần Jogger Vải kỹ thuật 185gsm Co giãn Xanh rêu và Be sáng
  {
    id: "prod-hn-jk-xanhreu-besang",
    slug: "quan-jogger-vai-ky-thuat-185gsm-xanh-reu-be-sang",
    name: "Quần Jogger Vải kỹ thuật 185gsm Co giãn Xanh rêu và Be sáng",
    shortName: "Quần Jogger Tech Rêu Be",
    categorySlug: "jogger-tech",
    categoryName: "Jogger vải kỹ thuật",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 389000,
    image: "img:apparel/hn-jk-xanhreu",
    gallery: ["img:apparel/hn-jk-xanhreu", "img:apparel/hn-jk-besang"],
    colors: [
      {
        code: "xanhreu",
        name: "Xanh rêu trầm",
        hex: "#6e725c",
        image: "img:apparel/hn-jk-xanhreu",
      },
      {
        code: "besang",
        name: "Be sáng",
        hex: "#d4c8b0",
        image: "img:apparel/hn-jk-besang",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-JK98",
      [
        {
          code: "xanhreu",
          name: "Xanh rêu trầm",
          hex: "#6e725c",
          image: "img:apparel/hn-jk-xanhreu",
        },
        {
          code: "besang",
          name: "Be sáng",
          hex: "#d4c8b0",
          image: "img:apparel/hn-jk-besang",
        },
      ],
      ALL_SIZES,
      389000,
      {
        xanhreu: {
          S: 14,
          M: 26,
          L: 24,
          XL: 12,
          "2XL": 3,
        },
        besang: {
          S: 12,
          M: 21,
          L: 20,
          XL: 10,
          "2XL": 0,
        },
      }
    ),
    fabric: "86% Nylon dệt thoi nhẹ trượt nước, 14% Spandex co giãn 4 chiều",
    gsm: 185,
    fit: "Relaxed tapered gọn cổ chân thoáng hông",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Giặt nước lạnh chế độ nhẹ, không dùng chất tẩy clo hay nước xả vải.",
      "Phơi kẹp cạp quần nơi thoáng gió, vải tự khô nhanh không cần là.",
    ],
    highlights: [
      "Trọng lượng vải 185gsm nhẹ thoáng, chống nhăn tốt cho đi du lịch, công tác và dạo phố.",
      "Hai tông màu sáng hiện đại xanh rêu trầm và be sáng dễ phối áo dệt kim tối màu.",
    ],
    description:
      "Quần jogger vải kỹ thuật unisex 185gsm hai sắc xanh rêu trầm và be sáng của Dệt Kim Hà Nội hướng đến sự nhẹ nhàng, lịch sự và linh hoạt trong mọi lịch trình di chuyển. Thành phần 86% nylon dệt thoi bề mặt mờ pha 14% spandex giúp quần co giãn bốn chiều êm ái, trượt nước mưa phùn nhẹ và giữ dáng phẳng ngay khi lấy từ ba lô du lịch. Phom Relaxed tapered thoáng phần hông đùi và thu gọn dần xuống cổ chân, cạp chun phối dây chỉnh gọn eo tạo sự dễ chịu suốt cả ngày. Giặt nước lạnh chế độ nhẹ, không dùng nước xả và phơi nơi râm gió. Hỗ trợ đổi trả miễn phí trong 7 ngày cùng giao nhanh 2-4 giờ nội thành Hà Nội.",
    sizeChart: JOGGER_SIZE_CHART,
    material: "nylon-tech",
    materialLabel: MATERIAL_LABELS["nylon-tech"],
    fitType: "relaxed",
    occasion: ["du-lich", "hang-ngay", "cong-so"],
    sport: ["di-bo"],
    fabricFeatures: ["co-gian-4-chieu", "truot-nuoc", "it-nhan", "nhanh-kho"],
    pattern: "tron",
    badges: [],
    isCombo: false,
    bundleIds: ["prod-hn-pk-do-xanhxo", "prod-tat-cotrung"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nu",
        heightCm: 166,
        weightKg: 54,
        measurements: "Eo 65 · Mông 92 cm",
        wearingSize: "S",
      },
    ],
    careInstructions: SPORT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Quần vải kỹ thuật màu be sáng có dễ giặt sạch vết bẩn không?",
        answer:
          "Lớp dệt nylon mật độ cao hạn chế thấm bụi và nước bẩn, đa số vết bắn nhẹ dễ làm sạch ngay khi giặt nước lạnh.",
      },
    ],
    wishlistCount: 183,
    salesRank: 98,
    createdAt: "2026-12-06T11:00:00+07:00",
    shopSizeChart: "jogger",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },

  // 99. Áo Dệt kim nam Cổ tim mịn 255gsm Đen tuyền và Nâu cát
  {
    id: "prod-hn-pk-nam-cotim-den",
    slug: "ao-det-kim-nam-co-tim-min-255gsm-den-tuyen-nau-cat",
    name: "Áo Dệt kim nam Cổ tim mịn 255gsm Đen tuyền và Nâu cát",
    shortName: "Áo Dệt kim Cổ tim Đen Nâu",
    categorySlug: "polo-det-kim",
    categoryName: "Polo dệt kim mịn",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 389000,
    originalPrice: 439000,
    image: "img:apparel/hn-knit-nam-den",
    gallery: ["img:apparel/hn-knit-nam-den", "img:apparel/hn-knit-naucat"],
    colors: [
      {
        code: "den",
        name: "Đen tuyền",
        hex: "#1b1f23",
        image: "img:apparel/hn-knit-nam-den",
      },
      {
        code: "naucat",
        name: "Nâu cát ấm",
        hex: "#bfa795",
        image: "img:apparel/hn-knit-naucat",
      },
    ],
    sizes: ALL_SIZES,
    skus: buildSkus(
      "HN-PK99",
      [
        {
          code: "den",
          name: "Đen tuyền",
          hex: "#1b1f23",
          image: "img:apparel/hn-knit-nam-den",
        },
        {
          code: "naucat",
          name: "Nâu cát ấm",
          hex: "#bfa795",
          image: "img:apparel/hn-knit-naucat",
        },
      ],
      ALL_SIZES,
      389000,
      {
        den: {
          S: 11,
          M: 24,
          L: 27,
          XL: 14,
          "2XL": 4,
        },
        naucat: {
          S: 13,
          M: 23,
          L: 21,
          XL: 10,
          "2XL": 2,
        },
      }
    ),
    fabric: "70% Viscose sợi mảnh dệt phẳng, 30% Nylon chống nhăn",
    gsm: 255,
    fit: "Tailored regular dễ mặc đơn hoặc phối sơ mi bên trong",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Cho vào túi giặt lưới khi giặt máy chế độ len mỏng dưới 30 độ C, không vắt xoắn mạnh.",
      "Phơi phẳng trên mặt lưới để giữ dáng vai và chiều dài thân áo.",
    ],
    highlights: [
      "Mắt dệt phẳng mịn 255gsm rủ gọn, cổ tim mở khéo léo để lộ cổ áo sơ mi công sở rất lịch lãm.",
      "Bo tay và bo gấu dệt liền thân đàn hồi chắc, giữ dáng tốt qua nhiều mùa thu đông.",
    ],
    description:
      "Áo dệt kim cổ tim mịn 255gsm của Dệt Kim Hà Nội là món đồ kinh điển của mùa thu đông, phù hợp để mặc riêng gọn gàng hoặc phối ngoài áo sơ mi trắng đi làm. Thành phần 70% viscose sợi mảnh và 30% nylon dệt máy phẳng giúp bề mặt áo mướt mịn, giữ ấm nhẹ, chống nhăn và không gây ngứa da. Đường cổ tim dệt gân bản 1,8 cm cân đối, bo cổ tay và bo gấu ôm gọn giúp tổng thể chỉn chu khi kết hợp cùng quần tây hoặc quần jogger vải kỹ thuật. Hai tông đen tuyền cổ điển và nâu cát ấm áp hợp cho cả nam và nữ. Giặt túi lưới chế độ nhẹ dưới 30 độ C, ép nhẹ nước và phơi phẳng trên lưới. Hỗ trợ đổi trả miễn phí 7 ngày tận nơi.",
    sizeChart: TOP_SIZE_CHART,
    material: "viscose-knit",
    materialLabel: MATERIAL_LABELS["viscose-knit"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay", "du-lich"],
    sport: [],
    fabricFeatures: ["it-nhan", "giu-form", "thoang-khi"],
    pattern: "tron",
    badges: ["ban-chay"],
    isCombo: false,
    bundleIds: ["prod-hn-jk-xamghi-kakireu", "prod-hn-tt-congso-hoatiet"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      {
        gender: "nam",
        heightCm: 176,
        weightKg: 71,
        measurements: "Ngực 96 · Eo 80 · Mông 95 cm",
        wearingSize: "L",
      },
    ],
    careInstructions: KNIT_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Mặc áo cổ tim 255gsm bên ngoài áo sơ mi có cần tăng kích cỡ không?",
        answer:
          "Nếu bạn thường xuyên mặc lồng ngoài áo sơ mi dài tay, chọn tăng một kích cỡ sẽ giúp phần vai và nách thoải mái hơn.",
      },
    ],
    wishlistCount: 217,
    salesRank: 99,
    createdAt: "2026-12-07T11:00:00+07:00",
    shopSizeChart: "top",
    collectionSlugs: ["cong-so-gon-gang"],
  },

  // 100. Combo 5 đôi Tất Cotton công sở cổ trung Họa tiết và Trắng gân
  {
    id: "prod-hn-tt-congso-hoatiet",
    slug: "combo-5-doi-tat-cotton-cong-so-co-trung-hoa-tiet-trang-gan",
    name: "Combo 5 đôi Tất Cotton công sở cổ trung Họa tiết và Trắng gân",
    shortName: "Combo 5 Tất công sở Họa tiết",
    categorySlug: "tat-co-trung",
    categoryName: "Tất cổ trung công sở",
    shopId: "shop-ha-noi",
    gender: "unisex",
    price: 139000,
    originalPrice: 169000,
    image: "img:apparel/hn-tt-congso-hoatiet",
    gallery: [
      "img:apparel/hn-tt-congso-hoatiet",
      "img:apparel/hn-tt-congso-trang",
      "img:apparel/hn-tt-congso-argyle",
    ],
    colors: [
      {
        code: "combo-hoatiet",
        name: "Bộ 5 đôi Họa tiết sọc công sở",
        hex: "#2e3c54",
        image: "img:apparel/hn-tt-congso-hoatiet",
      },
      {
        code: "combo-trang",
        name: "Bộ 5 đôi Trắng gân tinh gọn",
        hex: "#f1f3f4",
        image: "img:apparel/hn-tt-congso-trang",
      },
      {
        code: "combo-argyle",
        name: "Bộ 5 đôi Quả trám cổ điển",
        hex: "#6a64c4",
        image: "img:apparel/hn-tt-congso-argyle",
      },
    ],
    sizes: ["M", "L"],
    skus: buildSkus(
      "HN-TT100",
      [
        {
          code: "combo-hoatiet",
          name: "Bộ 5 đôi Họa tiết sọc công sở",
          hex: "#2e3c54",
          image: "img:apparel/hn-tt-congso-hoatiet",
        },
        {
          code: "combo-trang",
          name: "Bộ 5 đôi Trắng gân tinh gọn",
          hex: "#f1f3f4",
          image: "img:apparel/hn-tt-congso-trang",
        },
        {
          code: "combo-argyle",
          name: "Bộ 5 đôi Quả trám cổ điển",
          hex: "#6a64c4",
          image: "img:apparel/hn-tt-congso-argyle",
        },
      ],
      ["M", "L"],
      139000,
      {
        "combo-hoatiet": {
          M: 46,
          L: 42,
        },
        "combo-trang": {
          M: 50,
          L: 44,
        },
        "combo-argyle": {
          M: 34,
          L: 30,
        },
      }
    ),
    fabric: "80% Cotton chải kỹ, 17% Polyamide, 3% Elastane",
    gsm: 210,
    fit: "Cổ trung 18 cm dệt gân giữ cổ không tụt",
    origin: "Hà Nội, Việt Nam",
    careGuide: [
      "Lộn mặt trái khi giặt máy nước mát dưới 40 độ C để giữ sắc họa tiết sắc nét.",
      "Phơi nơi thoáng gió, tránh sấy nhiệt cao.",
    ],
    highlights: [
      "Họa tiết sọc mảnh và quả trám dệt trực tiếp bằng sợi nhuộm sẵn, tạo điểm nhấn tinh tế khi đi giày tây.",
      "Mũi tất nối liền mạch không cộm ngón, đệm gót dày tăng độ bền kèm chính sách bù lẻ tất thất lạc.",
    ],
    description:
      "Bộ 5 đôi tất cotton công sở cổ trung của Dệt Kim Hà Nội mang lại sự lựa chọn đa dạng cho tủ đồ đi làm gồm bộ họa tiết sọc tinh tế, bộ trắng gân tối giản và bộ họa tiết quả trám cổ điển. Dệt từ 80% cotton chải kỹ thoáng khí, 17% polyamide chống mòn gót và 3% elastane ở định lượng 210gsm, tất ôm gọn cổ chân cao 18 cm không bị tụt khi bước đi cả ngày dài. Mũi tất nối liền mạch êm ái với đầu ngón chân ngay cả khi mang giày da ôm phom. Có hai kích cỡ M (cỡ giày 38-41) và L (cỡ giày 42-45), đóng hộp 5 đôi tiện dùng trọn tuần làm việc. Giặt nước mát dưới 40 độ C và phơi râm. Áp dụng đổi trả 7 ngày kèm bù lẻ chiếc tất thất lạc.",
    sizeChart: SOCK_SIZE_CHART,
    material: "cotton-compact",
    materialLabel: MATERIAL_LABELS["cotton-compact"],
    fitType: "regular",
    occasion: ["cong-so", "hang-ngay"],
    sport: ["di-bo"],
    fabricFeatures: ["tham-hut", "khang-mui", "giu-form"],
    pattern: "phoi-mau",
    badges: ["ban-chay"],
    isCombo: false,
    isPack: true,
    bundleIds: ["prod-hn-pk-nam-cotim-den", "prod-hn-jk-xamghi-kakireu"],
    returnEligible: true,
    slaText: "Giao nhanh 2-4h nội thành · Kho Hà Nội",
    maxPerOrder: 5,
    modelInfo: [
      { gender: "nam", heightCm: 176, weightKg: 71, measurements: "Cỡ giày 42", wearingSize: "L" },
    ],
    careInstructions: COTTON_CARE,
    hasVideo: false,
    faqs: [
      {
        question: "Tất cổ trung 18 cm có che kín cổ chân khi ngồi vắt chéo chân mặc quần âu không?",
        answer:
          "Chiều cao 18 cm phủ qua mắt cá lên giữa bắp chân dưới, giữ vẻ lịch sự trọn vẹn khi ngồi họp cùng giày tây.",
      },
    ],
    wishlistCount: 268,
    salesRank: 100,
    createdAt: "2026-12-08T11:00:00+07:00",
    shopSizeChart: "sock",
    collectionSlugs: ["cong-so-gon-gang", "co-ban-hang-ngay"],
  },
];

export function getProductBySlug(slug: string): Product | undefined {
  return PRODUCTS.find((p) => p.slug === slug);
}

export function getProductById(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function getProductsByShop(shopId: string): Product[] {
  return PRODUCTS.filter((p) => p.shopId === shopId);
}

export function getProductsByCategory(
  categorySlug: CategorySlug | ApparelLeafCategorySlug
): Product[] {
  return PRODUCTS.filter((p) => p.categorySlug === categorySlug);
}

export function getProductsByCollection(collectionSlug: string): Product[] {
  return PRODUCTS.filter((p) => p.collectionSlugs?.includes(collectionSlug));
}

export function matchesGenderFilter(product: Product, filter: "all" | GenderCode): boolean {
  if (filter === "all") return true;
  if (filter === "unisex") return product.gender === "unisex";
  return product.gender === filter || product.gender === "unisex";
}

export function getTotalStock(product: Product): number {
  return product.skus.reduce((sum, sku) => sum + sku.stock, 0);
}

export function getSku(
  product: Product,
  colorCode: string,
  size: SizeCode
): ProductSku | undefined {
  return product.skus.find((s) => s.colorCode === colorCode && s.size === size);
}
