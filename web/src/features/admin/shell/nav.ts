import {
  BookOpen,
  FileText,
  Flag,
  Globe,
  Headset,
  LayoutDashboard,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Wallet,
  Zap,
} from "lucide-react";
import type { AppCommandItem, AppNavGroup, AppNavItem } from "@/components/app";
import { canAccessAdminPath, roleHasCapability } from "@/lib/admin-rbac";

export const ADMIN_SIDEBAR_STORAGE_KEY = "nm.admin.sidebar.v1";

export interface AdminNavCounts {
  pendingShopApprovals: number;
  pendingProductReviews: number;
  openComplaintsCount: number;
  openSupportTicketsCount?: number;
  pendingSiteReviews?: number;
  ledgerUnbalanced: boolean;
  pendingApprovalsCount: number;
}

interface AdminNavSpec {
  groupTitle: string;
  items: Array<
    AppNavItem & {
      keywords: string[];
    }
  >;
}

function getAdminNavSpecs(role: string, counts: AdminNavCounts): AdminNavSpec[] {
  const canReadApprovals = roleHasCapability(role, "approvals.read");
  const approvalsBadge =
    canReadApprovals && counts.pendingApprovalsCount > 0 ? counts.pendingApprovalsCount : undefined;

  const rawGroups: AdminNavSpec[] = [
    {
      groupTitle: "Điều hành",
      items: [
        {
          href: "/admin",
          label: "Tổng quan",
          icon: LayoutDashboard,
          match: "exact",
          keywords: ["tong quan", "overview", "dashboard", "hang doi", "suc khoe", "gmv"],
        },
        {
          href: "/admin/shops",
          label: "Duyệt cửa hàng",
          icon: Store,
          badge: counts.pendingShopApprovals > 0 ? counts.pendingShopApprovals : undefined,
          keywords: [
            "duyet cua hang",
            "cua hang",
            "ho so",
            "giay phep kinh doanh",
            "ngan hang",
            "tam khoa",
          ],
        },
        {
          href: "/admin/moderation",
          label: "Kiểm duyệt sản phẩm",
          icon: ShieldCheck,
          badge: counts.pendingProductReviews > 0 ? counts.pendingProductReviews : undefined,
          keywords: ["kiem duyet san pham", "kiem duyet", "moderation", "sku", "tu khoa cam"],
        },
        {
          href: "/admin/disputes",
          label: "Khiếu nại",
          icon: Flag,
          badge: counts.openComplaintsCount > 0 ? counts.openComplaintsCount : undefined,
          keywords: ["khieu nai", "tranh chap", "hoan tien", "tra hang", "returns"],
        },
        {
          href: "/admin/support",
          label: "Hỗ trợ CSKH",
          icon: Headset,
          badge:
            (counts.openSupportTicketsCount ?? 0) > 0 ? counts.openSupportTicketsCount : undefined,
          keywords: [
            "ho tro",
            "cskh",
            "phieu ho tro",
            "ticket",
            "handoff",
            "tro ly ai",
            "cham soc khach hang",
            "chat luong tro ly",
          ],
        },
        {
          href: "/admin/policies",
          label: "Chính sách Trợ lý AI",
          icon: BookOpen,
          keywords: ["chinh sach", "tro ly ai", "policies", "faq", "rag", "markdown", "tri thuc"],
        },
      ],
    },
    {
      groupTitle: "Kinh doanh",
      items: [
        {
          href: "/admin/sites",
          label: "Website cửa hàng",
          icon: Globe,
          badge: (counts.pendingSiteReviews ?? 0) > 0 ? counts.pendingSiteReviews : undefined,
          keywords: [
            "website cua hang",
            "duyet website",
            "quy tac duyet",
            "website",
            "ten mien",
            "domain",
            "subdomain",
            "storefront",
          ],
        },
        {
          href: "/admin/flash-sale",
          label: "Flash Sale",
          icon: Zap,
          keywords: ["Flash Sale", "khung gio", "suat", "giam gia", "khuyen mai"],
        },
      ],
    },
    {
      groupTitle: "Hệ thống",
      items: [
        {
          href: "/admin/reconciliation",
          label: "Đối soát & sổ cái",
          icon: Wallet,
          badge: counts.ledgerUnbalanced ? 1 : undefined,
          keywords: [
            "doi soat",
            "so cai",
            "ghi kep",
            "thanh toan",
            "hoan tien",
            "ledger",
            "reconcile",
          ],
        },
        {
          href: "/admin/settings",
          label: "Cài đặt nền tảng",
          icon: SlidersHorizontal,
          badge: approvalsBadge,
          keywords: [
            "cai dat nen tang",
            "danh muc",
            "hoa hong",
            "nguoi dung",
            "nhan vien",
            "phan quyen",
            "rbac",
            "duyet hai nguoi",
            "cong thanh toan",
            "don vi van chuyen",
          ],
        },
        {
          href: "/admin/audit-log",
          label: "Nhật ký hoạt động",
          icon: FileText,
          keywords: ["nhat ky hoat dong", "audit log", "lich su"],
        },
      ],
    },
  ];

  return rawGroups
    .map((group) => ({
      groupTitle: group.groupTitle,
      items: group.items.filter((item) => canAccessAdminPath(role, item.href)),
    }))
    .filter((group) => group.items.length > 0);
}

export function buildAdminNavGroups(role: string, counts: AdminNavCounts): AppNavGroup[] {
  return getAdminNavSpecs(role, counts).map((group) => ({
    title: group.groupTitle,
    items: group.items.map((item) => ({
      href: item.href,
      label: item.label,
      icon: item.icon,
      badge: item.badge,
      external: item.external,
      children: item.children,
      match: item.match,
    })),
  }));
}

export function buildAdminCommandItems(role: string): AppCommandItem[] {
  const emptyCounts: AdminNavCounts = {
    pendingShopApprovals: 0,
    pendingProductReviews: 0,
    openComplaintsCount: 0,
    openSupportTicketsCount: 0,
    ledgerUnbalanced: false,
    pendingApprovalsCount: 0,
  };

  const navCommands: AppCommandItem[] = getAdminNavSpecs(role, emptyCounts).flatMap((group) =>
    group.items.map((item) => ({
      label: item.label,
      group: group.groupTitle,
      href: item.href,
      keywords: [item.href, group.groupTitle, ...item.keywords],
    }))
  );

  navCommands.push({
    label: "Trang chủ NexusMart",
    group: "Chuyển khu vực",
    href: "/",
    keywords: ["trang chu", "nexusmart", "home", "nen tang"],
  });

  return navCommands;
}
