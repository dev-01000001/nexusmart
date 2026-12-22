import { useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/context/StoreContext";
import { reorderLines } from "./orderReorderHelpers";
import type { OrderView } from "./orderView";

/** "Mua lại": puts the bought lines of an order back in the cart and opens it. */
export function useReorder() {
  const router = useRouter();
  const { addToCart, showToast } = useStore();
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  const reorder = async (order: OrderView, loginNext: string) => {
    const lines = reorderLines(order);
    let added = 0;
    setReorderingId(order.id);
    try {
      for (const line of lines) {
        const res = await addToCart(line);
        if (res.unauthenticated) {
          router.push(`/login?next=${encodeURIComponent(loginNext)}`);
          return;
        }
        if (res.ok) added += 1;
      }
      if (added === 0) {
        showToast("Sản phẩm trong đơn hàng hiện đã hết hàng.");
        return;
      }
      showToast(
        added === lines.length
          ? `Đã thêm ${added} sản phẩm vào giỏ hàng.`
          : `Đã thêm ${added}/${lines.length} sản phẩm vào giỏ hàng. Phần còn lại đã hết hàng hoặc ngừng bán.`
      );
      router.push("/cart");
    } finally {
      setReorderingId(null);
    }
  };

  return { reorder, reorderingId };
}
