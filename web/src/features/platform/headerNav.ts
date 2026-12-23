// Pure navigation model for the root platform header mega menu and mobile drawer.
// Kept free of React/Next imports so unit tests can inspect it directly in Node.

export type HeaderFeatureIconKey =
  | "templates"
  | "domain"
  | "preview"
  | "sku"
  | "promotion"
  | "assistant"
  | "cod"
  | "vietqr"
  | "shipping"
  | "orders"
  | "ai-reports"
  | "messages";

export interface HeaderFeatureItem {
  id: string;
  icon: HeaderFeatureIconKey;
  title: string;
  description: string;
  href: string;
}

export interface HeaderFeatureGroup {
  id: string;
  title: string;
  items: readonly HeaderFeatureItem[];
}

export const HEADER_FEATURE_GROUPS: readonly HeaderFeatureGroup[] = [
  {
    id: "website-design",
    title: "Thiết kế website",
    items: [
      {
        id: "templates",
        icon: "templates",
        title: "8 mẫu giao diện",
        description: "Tùy chỉnh màu nhấn, font chữ, sáng tối.",
        href: "/#tinh-nang",
      },
      {
        id: "domain",
        icon: "domain",
        title: "Tên miền riêng",
        description: "Tên miền phụ HTTPS hoặc tên miền riêng.",
        href: "/#tinh-nang",
      },
      {
        id: "preview",
        icon: "preview",
        title: "Xem trước và xuất bản",
        description: "Lưu nháp, xem trước và khôi phục bản cũ.",
        href: "/#tinh-nang",
      },
    ],
  },
  {
    id: "selling",
    title: "Bán hàng",
    items: [
      {
        id: "sku",
        icon: "sku",
        title: "Sản phẩm và tồn kho theo SKU",
        description: "Biến thể, tồn kho từng SKU và bộ sưu tập.",
        href: "/#tinh-nang",
      },
      {
        id: "promotion",
        icon: "promotion",
        title: "Mã giảm giá và Flash Sale",
        description: "Tạo mã giảm giá cửa hàng và Flash Sale.",
        href: "/#tinh-nang",
      },
      {
        id: "assistant",
        icon: "assistant",
        title: "Trợ lý AI cho khách hàng",
        description: "Giải đáp câu hỏi thường gặp trên website.",
        href: "/#tinh-nang",
      },
    ],
  },
  {
    id: "payment-shipping",
    title: "Thanh toán và vận chuyển",
    items: [
      {
        id: "cod",
        icon: "cod",
        title: "Thanh toán khi nhận hàng (COD)",
        description: "Thu hộ COD và đối soát theo từng đơn.",
        href: "/#tinh-nang",
      },
      {
        id: "vietqr",
        icon: "vietqr",
        title: "Chuyển khoản VietQR",
        description: "Khách quét mã VietQR bằng ứng dụng ngân hàng.",
        href: "/help#payment-reconciliation",
      },
      {
        id: "shipping",
        icon: "shipping",
        title: "Phí vận chuyển theo tỉnh, phường",
        description: "Tính phí theo 34 tỉnh thành và phường xã.",
        href: "/#tinh-nang",
      },
    ],
  },
  {
    id: "operations",
    title: "Vận hành",
    items: [
      {
        id: "orders",
        icon: "orders",
        title: "Đơn hàng và vận đơn",
        description: "Xử lý đơn, tạo và in vận đơn hàng loạt.",
        href: "/#kenh-nguoi-ban",
      },
      {
        id: "ai-reports",
        icon: "ai-reports",
        title: "Báo cáo AI bằng tiếng Việt",
        description: "Hỏi đáp doanh thu, đơn hàng, hoàn hủy.",
        href: "/#kenh-nguoi-ban",
      },
      {
        id: "messages",
        icon: "messages",
        title: "Tin nhắn với khách hàng",
        description: "Nhận và phản hồi hội thoại tập trung.",
        href: "/#kenh-nguoi-ban",
      },
    ],
  },
];

export const HEADER_FEATURE_SPOTLIGHT = {
  imageSrc: "/banners/vietnam-workshop.jpg",
  imageAlt: "Xưởng sản xuất tại Việt Nam vận hành cửa hàng trên NexusMart",
  title: "Kênh Người Bán",
  description: "Quản lý giao diện, sản phẩm, đơn hàng và đối soát tập trung tại một nơi.",
  ctaLabel: "Mở cửa hàng",
  href: "/register?role=seller",
} as const;
