import {
  Home,
  LayoutTemplate,
  MessageSquare,
  Package,
  Settings,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag,
  Users,
  Wallet,
} from "lucide-react";
import type { AppNavGroup } from "@/components/app";
import type { SellerSiteSummary } from "../site/siteSummary";
export {
  SELLER_DATA_SEARCH_GROUP,
  buildSellerCommandItems,
  buildSellerSearchCommandItems,
  type SellerCommandItem,
} from "./sellerCommandHelpers";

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
        { href: "/seller/site?tab=seo", label: "Tối ưu tìm kiếm trang chủ" },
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
      href: "/seller/ai-reports",
      label: "Báo cáo AI",
      icon: Sparkles,
    },
    {
      href: "/seller/profile",
      label: "Cài đặt",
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
          children: [
            {
              href: "/seller/returns",
              label: "Trả hàng/Hoàn tiền",
              badge: pendingReturnsCount > 0 ? pendingReturnsCount : undefined,
            },
          ],
        },
        {
          href: "/seller/products",
          label: "Sản phẩm",
          icon: Package,
          children: [
            { href: "/seller/products/new", label: "Thêm sản phẩm" },
            { href: "/seller/products/collections", label: "Bộ sưu tập" },
          ],
        },
        {
          href: "/seller/promotions",
          label: "Khuyến mãi",
          icon: Tag,
        },
        {
          href: "/seller/finance",
          label: "Tài chính",
          icon: Wallet,
        },
      ],
    },
    {
      title: "Khách hàng",
      items: [
        {
          href: "/seller/customers",
          label: "Khách hàng",
          icon: Users,
        },
        {
          href: "/seller/chat",
          label: "Tin nhắn",
          icon: MessageSquare,
          badge: unreadChatCount > 0 ? unreadChatCount : undefined,
        },
        {
          href: "/seller/engagement?tab=reviews",
          matchHref: "/seller/engagement",
          label: "Đánh giá",
          icon: Star,
        },
      ],
    },
    {
      title: "Cửa hàng",
      items: storeItems,
    },
  ];
}
