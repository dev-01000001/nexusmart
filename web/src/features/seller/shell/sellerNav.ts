import {
  FileText,
  Home,
  LayoutTemplate,
  MessageSquare,
  Package,
  RotateCcw,
  Settings,
  ShoppingBag,
  Sparkles,
  Store,
  Tag,
  Users,
  Wallet,
} from "lucide-react";
import type { AppCommandItem, AppNavGroup } from "@/components/app";
import type { SellerSiteSummary } from "../site/siteSummary";

export const SELLER_SIDEBAR_STORAGE_KEY = "nm.seller.sidebarCollapsed";

export interface SellerNavBuildParams {
  hasOperationalShop: boolean;
  pendingOrdersCount: number;
  pendingReturnsCount: number;
  unreadChatCount: number;
  site: SellerSiteSummary;
}

export function buildSellerNavGroups({
  hasOperationalShop,
  pendingOrdersCount,
  pendingReturnsCount,
  unreadChatCount,
  site,
}: SellerNavBuildParams): AppNavGroup[] {
  if (!hasOperationalShop) {
    return [
      {
        title: "Đăng ký cửa hàng",
        items: [
          {
            href: "/seller",
            label: "Mở cửa hàng",
            icon: Store,
            match: "exact",
          },
        ],
      },
    ];
  }

  const storeItems: AppNavGroup["items"] = [
    {
      href: "/seller/site",
      label: "Thiết kế website",
      icon: LayoutTemplate,
      children: [
        { href: "/seller/site/pages", label: "Trang nội dung" },
        { href: "/seller/site?tab=navigation", label: "Menu điều hướng" },
        { href: "/seller/site?tab=seo", label: "SEO trang chủ" },
        { href: "/seller/site/domains", label: "Tên miền riêng" },
        { href: "/seller/site/preview", label: "Xem trước" },
      ],
    },
  ];

  if (site.url) {
    storeItems.push({
      href: site.url,
      label: "Xem website",
      icon: Store,
      external: true,
    });
  }

  storeItems.push(
    {
      href: "/seller/finance",
      label: "Tài chính",
      icon: Wallet,
    },
    {
      href: "/seller/assistant",
      label: "Trợ lý AI",
      icon: Sparkles,
    },
    {
      href: "/seller/profile",
      label: "Hồ sơ cửa hàng",
      icon: Settings,
    }
  );

  return [
    {
      title: "Vận hành",
      items: [
        {
          href: "/seller",
          label: "Tổng quan",
          icon: Home,
          match: "exact",
        },
        {
          href: "/seller/orders",
          label: "Đơn hàng",
          icon: ShoppingBag,
          badge: pendingOrdersCount > 0 ? pendingOrdersCount : undefined,
        },
        {
          href: "/seller/returns",
          label: "Trả hàng/Hoàn tiền",
          icon: RotateCcw,
          badge: pendingReturnsCount > 0 ? pendingReturnsCount : undefined,
        },
        {
          href: "/seller/products",
          label: "Sản phẩm",
          icon: Package,
          children: [
            { href: "/seller/products/new", label: "Thêm sản phẩm mới" },
            { href: "/seller/products/collections", label: "Bộ sưu tập" },
          ],
        },
        {
          href: "/seller/promotions",
          label: "Khuyến mãi",
          icon: Tag,
        },
      ],
    },
    {
      title: "Khách hàng",
      items: [
        {
          href: "/seller/customers",
          label: "Danh sách khách hàng",
          icon: Users,
        },
        {
          href: "/seller/chat",
          label: "Tin nhắn",
          icon: MessageSquare,
          badge: unreadChatCount > 0 ? unreadChatCount : undefined,
        },
        {
          href: "/seller/engagement",
          label: "Thông báo & đánh giá",
          icon: FileText,
        },
      ],
    },
    {
      title: "Cửa hàng",
      items: storeItems,
    },
  ];
}

export function buildSellerCommandItems({
  hasOperationalShop,
}: {
  hasOperationalShop: boolean;
}): AppCommandItem[] {
  if (!hasOperationalShop) {
    return [
      {
        label: "Mở cửa hàng",
        group: "Đăng ký cửa hàng",
        href: "/seller",
        keywords: ["mo cua hang", "dang ky cua hang", "mo gian hang", "dang ky shop", "onboarding"],
      },
      {
        label: "Về trang chủ NexusMart",
        group: "Nền tảng",
        href: "/",
        keywords: ["trang chu", "nexusmart"],
      },
    ];
  }

  return [
    {
      label: "Tổng quan",
      group: "Vận hành",
      href: "/seller",
      keywords: ["tong quan", "hom nay", "dashboard", "bieu do", "doanh thu", "bao cao"],
    },
    {
      label: "Đơn hàng",
      group: "Vận hành",
      href: "/seller/orders",
      keywords: ["don hang", "xac nhan", "van chuyen", "giao hang", "cod", "vietqr"],
    },
    {
      label: "Trả hàng/Hoàn tiền",
      group: "Vận hành",
      href: "/seller/returns",
      keywords: ["tra hang", "hoan tien", "doi tra", "tranh chap", "return"],
    },
    {
      label: "Sản phẩm",
      group: "Vận hành",
      href: "/seller/products",
      keywords: ["san pham", "sku", "ton kho", "nhap hang", "bien the", "csv"],
    },
    {
      label: "Bộ sưu tập",
      group: "Vận hành",
      href: "/seller/products/collections",
      keywords: ["bo suu tap", "collection", "nhom san pham", "tu dong", "thu cong"],
    },
    {
      label: "Khuyến mãi",
      group: "Vận hành",
      href: "/seller/promotions",
      keywords: ["khuyen mai", "ma giam gia", "voucher", "flash sale", "chuong trinh"],
    },
    {
      label: "Danh sách khách hàng",
      group: "Khách hàng",
      href: "/seller/customers",
      keywords: ["danh sach khach hang", "khach hang", "ho so khach", "crm", "ghi chu", "tag"],
    },
    {
      label: "Tin nhắn",
      group: "Khách hàng",
      href: "/seller/chat",
      keywords: ["tin nhan", "chat", "hop thu", "khach hang", "hoi thoai"],
    },
    {
      label: "Thông báo & đánh giá",
      group: "Khách hàng",
      href: "/seller/engagement",
      keywords: ["thong bao", "danh gia", "tuong tac", "ai"],
    },
    {
      label: "Thiết kế website",
      group: "Cửa hàng",
      href: "/seller/site",
      keywords: [
        "thiet ke website",
        "website cua hang",
        "site ban hang",
        "template",
        "mau giao dien",
        "ten mien",
        "xuat ban",
      ],
    },
    {
      label: "Trang nội dung",
      group: "Cửa hàng",
      href: "/seller/site/pages",
      keywords: ["trang noi dung", "trang tinh", "gioi thieu", "chinh sach", "pages"],
    },
    {
      label: "Menu điều hướng",
      group: "Cửa hàng",
      href: "/seller/site?tab=navigation",
      keywords: ["menu dieu huong", "dieu huong", "navigation", "header", "footer"],
    },
    {
      label: "SEO trang chủ",
      group: "Cửa hàng",
      href: "/seller/site?tab=seo",
      keywords: ["seo trang chu", "seo", "meta title", "meta description", "og image"],
    },
    {
      label: "Tài chính",
      group: "Cửa hàng",
      href: "/seller/finance",
      keywords: ["tai chinh", "so du", "doi soat", "so cai", "hoa hong", "ngan hang"],
    },
    {
      label: "Trợ lý AI",
      group: "Cửa hàng",
      href: "/seller/assistant",
      keywords: [
        "tro ly ai",
        "cau hoi thuong gap",
        "chatbot",
        "bao cao ai",
        "phan tich",
        "doanh thu",
        "tro ly",
      ],
    },
    {
      label: "Hồ sơ cửa hàng",
      group: "Cửa hàng",
      href: "/seller/profile",
      keywords: [
        "ho so cua hang",
        "ho so",
        "kho lay hang",
        "dia chi",
        "van chuyen",
        "mien phi van chuyen",
        "freeship",
        "tra loi tu dong",
      ],
    },
    {
      label: "Thêm sản phẩm mới",
      group: "Thao tác nhanh",
      href: "/seller/products/new",
      keywords: ["them san pham moi", "tao sku", "dang ban"],
    },
    {
      label: "Tạo bộ sưu tập mới",
      group: "Thao tác nhanh",
      href: "/seller/products/collections/new",
      keywords: ["tao bo suu tap moi", "them bo suu tap", "collection"],
    },
    {
      label: "Đơn chờ chuẩn bị",
      group: "Thao tác nhanh",
      href: "/seller/orders?status=CONFIRMED",
      keywords: ["don cho chuan bi", "don cho xac nhan", "confirmed", "xu ly"],
    },
    {
      label: "SKU sắp hết hàng",
      group: "Thao tác nhanh",
      href: "/seller/products?filter=LOW_OOS",
      keywords: ["sku sap het hang", "ton kho thap", "nhap ton"],
    },
    {
      label: "Xử lý yêu cầu trả hàng/hoàn tiền",
      group: "Thao tác nhanh",
      href: "/seller/returns",
      keywords: ["duyet yeu cau doi tra", "tra hang", "hoan tien", "return"],
    },
    {
      label: "Quản lý tên miền riêng",
      group: "Thao tác nhanh",
      href: "/seller/site/domains",
      keywords: ["ten mien rieng", "dns", "domain", "website"],
    },
    {
      label: "Xem trước bản nháp website",
      group: "Thao tác nhanh",
      href: "/seller/site/preview",
      keywords: ["xem truoc ban nhap", "preview website", "preview site"],
    },
  ];
}
