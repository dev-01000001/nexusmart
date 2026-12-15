import React from "react";
import { SlidersHorizontal } from "lucide-react";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";
import { SHOWCASE_TEMPLATES } from "./showcaseTemplates";
import { StorefrontStageMini } from "./StorefrontStageMini";

const STUDIO_SECTIONS = [
  { label: "Đầu trang", active: false },
  { label: "Ảnh bìa", active: true },
  { label: "Bộ sưu tập", active: false },
  { label: "Sản phẩm nổi bật", active: false },
  { label: "Chân trang", active: false },
] as const;

export function HomeStudioSection() {
  return (
    <section className="bg-muted py-20 md:py-28" aria-labelledby="platform-studio-heading">
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 md:gap-12`}>
        <div className="flex max-w-3xl flex-col gap-4" data-reveal="">
          <h2 id="platform-studio-heading" className={`${HOME_SECTION_H2} text-foreground`}>
            Thiết kế website theo dấu ấn thương hiệu
          </h2>
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground md:text-lg">
            Chọn từ 8 mẫu có sẵn, chỉnh sửa trên bản nháp, xem trước trước khi xuất bản và khôi phục
            phiên bản cũ bất cứ lúc nào.
          </p>
        </div>

        <div
          className="overflow-hidden rounded-2xl bg-card shadow-card"
          role="img"
          aria-label="Minh họa trình chỉnh sửa giao diện ở trạng thái bản nháp gồm danh sách khối bên trái và khung xem trước website bên phải"
          data-reveal="scale"
        >
          <div
            className="flex items-center justify-between border-b border-border bg-card px-5 py-3.5"
            aria-hidden="true"
          >
            <div className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-border" />
              <span className="size-2.5 rounded-full bg-border" />
              <span className="size-2.5 rounded-full bg-border" />
            </div>
            <span className="text-xs font-medium text-muted-foreground">
              Thiết kế website · Bản nháp
            </span>
            <SlidersHorizontal className="size-4 text-brand" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)]" aria-hidden="true">
            <div className="flex flex-col gap-3 border-b border-border bg-card p-5 lg:border-r lg:border-b-0">
              <p className="text-xs font-medium text-muted-foreground">Bố cục trang chủ</p>
              <ul className="flex flex-wrap gap-1.5 lg:flex-col">
                {STUDIO_SECTIONS.map((item) => (
                  <li
                    key={item.label}
                    className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm ${
                      item.active
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    <span
                      className={`size-1.5 flex-none rounded-full ${
                        item.active ? "bg-brand" : "bg-muted-foreground/50"
                      }`}
                    />
                    <span>{item.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex min-h-80 bg-muted p-4 sm:min-h-96 sm:p-6 lg:min-h-112">
              <StorefrontStageMini
                template={SHOWCASE_TEMPLATES[3]}
                variant="studio"
                selectedLabel="Ảnh bìa"
                decorative
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
