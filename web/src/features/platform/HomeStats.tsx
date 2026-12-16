import React from "react";
import { PLATFORM_TEMPLATES } from "@/features/site/templateCatalog";
import { formatInt } from "@/lib/format";
import { PROVINCES } from "@/lib/provinces";
import type { DirectoryResult } from "./directory.server";
import { buildHomeStats } from "./homeModel";
import { HOME_SECTION_H2, PLATFORM_CONTAINER } from "./platformStyles";

export interface HomeStatsProps {
  directory: DirectoryResult;
}

const TEMPLATE_COUNT = PLATFORM_TEMPLATES.length;
const PROVINCE_COUNT = PROVINCES.length;
// 3.321 phường/xã/đặc khu theo QĐ 19/2025/QĐ-TTg trong danh mục địa giới 2 cấp của dịch vụ vận chuyển
// (nguồn: docs/contracts.md dòng 21, 484 và services/shipping/internal/address/data/vn_admin_2025.json.gz).
const SHIPPING_WARD_COUNT = 3321;

export function HomeStats({ directory }: HomeStatsProps) {
  const items = buildHomeStats({
    directoryOk: directory.ok,
    directoryTotal: directory.ok ? directory.total : 0,
    templateCount: TEMPLATE_COUNT,
    provinceCount: PROVINCE_COUNT,
    wardCount: SHIPPING_WARD_COUNT,
  });

  if (items.length === 0) {
    return null;
  }

  return (
    <section
      className="border-b border-border bg-background py-16 md:py-24"
      aria-labelledby="platform-stats-heading"
    >
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-10 md:gap-14`}>
        <h2
          id="platform-stats-heading"
          className={`${HOME_SECTION_H2} max-w-2xl text-foreground`}
          data-reveal=""
        >
          Sẵn sàng bán hàng trên toàn quốc
        </h2>

        <dl
          className={
            items.length >= 4
              ? "grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-4 lg:gap-x-8"
              : "grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-3 lg:gap-x-8"
          }
        >
          {items.map((stat) => (
            <div
              key={stat.id}
              className="flex min-w-0 flex-col-reverse gap-2.5 border-l border-border pl-5 sm:pl-6"
              data-reveal="count"
            >
              <dt className="text-sm leading-snug text-muted-foreground">{stat.label}</dt>
              <dd
                className="text-5xl font-light tracking-tight text-foreground tabular-nums md:text-6xl"
                data-count-to={stat.value}
              >
                {formatInt(stat.value)}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
