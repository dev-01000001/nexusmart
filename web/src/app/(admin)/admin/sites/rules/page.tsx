import React from "react";
import type { Metadata } from "next";
import { ErrorState, PageHeader } from "@/components/app";
import { roleHasCapability } from "@/lib/admin-rbac";
import { AdminSitePublishRules } from "@/features/admin/sites/AdminSitePublishRules";
import { AdminSitesTabs } from "@/features/admin/sites/AdminSitesTabs";
import { guardAdminSitesPage } from "@/features/admin/sites/AdminSitesGuard";
import {
  loadPendingSiteReviewCount,
  loadSitePublishRules,
} from "@/features/admin/sites/adminSiteReviewsServer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Quy tắc duyệt website",
};

export default async function AdminSitePublishRulesPage() {
  const guard = await guardAdminSitesPage("Quy tắc duyệt website", "/admin/sites/rules");
  if (guard.denied) return guard.denied;

  const role = guard.session.user.role;
  const [res, pendingCount] = await Promise.all([
    loadSitePublishRules(),
    loadPendingSiteReviewCount(role),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quy tắc duyệt website"
        subtitle="Chọn khi nào nội dung website phải được duyệt trước khi khách nhìn thấy."
      />
      <AdminSitesTabs active="rules" pendingCount={pendingCount} />
      {res.error !== null ? (
        <ErrorState
          title="Không thể tải quy tắc duyệt"
          description={res.error}
          retryHref="/admin/sites/rules"
        />
      ) : (
        <AdminSitePublishRules
          initialRules={res.data.rules}
          reviewerCount={res.data.reviewer_count}
          canEdit={roleHasCapability(role, "sites.publish_rules.write")}
        />
      )}
    </div>
  );
}
