import React from "react";
import type { Metadata } from "next";
import { requireSellerPage } from "@/features/seller/sellerServer";
import { SellerChatClient } from "./SellerChatClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tin nhắn",
};

export default async function SellerChatPage() {
  const session = await requireSellerPage();
  return <SellerChatClient sellerUserId={session.user.id} />;
}
