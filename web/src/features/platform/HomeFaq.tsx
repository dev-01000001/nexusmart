import React from "react";
import { Plus } from "lucide-react";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";

const PLATFORM_FAQS = [
  {
    id: "diff",
    question: "NexusMart khác gì sàn thương mại điện tử?",
    answer:
      "Mỗi thương hiệu sở hữu website riêng, giao diện riêng và tập khách hàng riêng, không hiển thị sản phẩm đối thủ trên trang bán hàng của bạn.",
  },
  {
    id: "buyer",
    question: "Khách hàng mua sắm và theo dõi đơn hàng ở đâu?",
    answer:
      "Khách hàng truy cập trực tiếp website của từng cửa hàng từ danh sách cửa hàng. Giỏ hàng, thanh toán và tra cứu đơn hàng được tách bạch theo từng cửa hàng.",
  },
  {
    id: "theme",
    question: "Có thể thay đổi giao diện sau khi xuất bản không?",
    answer:
      "Có. Bạn chỉnh sửa trên bản nháp, xem trước rồi xuất bản phiên bản mới, đồng thời có thể khôi phục phiên bản cũ bất cứ lúc nào.",
  },
  {
    id: "payment",
    question: "Website cửa hàng hỗ trợ những phương thức thanh toán nào?",
    answer:
      "Mỗi cửa hàng tích hợp sẵn thanh toán khi nhận hàng (COD) và chuyển khoản VietQR tự động xác nhận trạng thái giao dịch.",
  },
  {
    id: "directory",
    question: "Khi nào cửa hàng hiển thị trong danh sách cửa hàng?",
    answer:
      "Ngay khi hồ sơ cửa hàng được duyệt và bạn chọn Xuất bản trong Kênh Người Bán. Website ở trạng thái bản nháp hoặc tạm khóa sẽ tự động ẩn.",
  },
] as const;

export function HomeFaq() {
  return (
    <section
      id="cau-hoi"
      data-home-cta-guard=""
      className="-scroll-mt-4 bg-background py-20 md:py-28"
      aria-labelledby="platform-faq-heading"
    >
      <div className={PLATFORM_CONTAINER}>
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="lg:sticky lg:top-24 lg:col-span-4">
            <h2
              id="platform-faq-heading"
              className={`${HOME_SECTION_H2} text-foreground`}
              data-reveal=""
            >
              Câu hỏi thường gặp
            </h2>
          </div>

          <div className="border-t border-border lg:col-span-8" data-reveal="rows">
            {PLATFORM_FAQS.map((item) => (
              <details
                key={item.id}
                name="platform-faq"
                className="nm-faq-item group border-b border-border"
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                  <span className="text-base font-medium text-foreground transition-colors group-hover:text-brand md:text-lg">
                    {item.question}
                  </span>
                  <span
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-colors group-hover:bg-brand"
                    aria-hidden="true"
                  >
                    <Plus className="size-4 transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none" />
                  </span>
                </summary>
                <div className="pr-12 pb-6">
                  <p className="max-w-prose text-sm leading-relaxed text-muted-foreground md:text-base">
                    {item.answer}
                  </p>
                </div>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
