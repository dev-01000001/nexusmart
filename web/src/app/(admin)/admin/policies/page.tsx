import React from "react";
import type { Metadata } from "next";
import { gw } from "@/lib/server/gateway";
import { requireCapability } from "@/lib/server/session";
import { AdminPoliciesClient } from "@/features/admin/AdminPoliciesClient";
import type {
  AdminPolicyDoc,
  AdminPolicyListResponse,
} from "@/features/admin/adminAssistantHelpers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Chính sách Trợ lý AI",
};

export default async function AdminPoliciesPage() {
  await requireCapability("assistant_policies.read");

  let initialDocs: AdminPolicyDoc[] = [];
  let initialRagReloadedAt = "";
  let loadError: string | null = null;

  try {
    const res = await gw<AdminPolicyListResponse>("/api/v1/admin/assistant/policies");
    initialDocs = res.docs ?? [];
    initialRagReloadedAt = res.rag_reloaded_at ?? "";
  } catch {
    loadError = "Không thể tải danh sách chính sách Trợ lý AI. Vui lòng thử lại.";
  }

  return (
    <AdminPoliciesClient
      initialDocs={initialDocs}
      initialRagReloadedAt={initialRagReloadedAt}
      loadError={loadError}
    />
  );
}
