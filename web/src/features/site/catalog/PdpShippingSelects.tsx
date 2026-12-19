"use client";

import React from "react";
import type { GatewayProvince, GatewayWard } from "@/lib/gateway-types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface PdpShippingSelectsProps {
  provinces: GatewayProvince[];
  wards: GatewayWard[];
  provinceCode: string;
  wardCode: string;
  loadingWards: boolean;
  onProvinceChange: (code: string) => void;
  onWardChange: (code: string) => void;
}

export function PdpShippingSelects({
  provinces,
  wards,
  provinceCode,
  wardCode,
  loadingWards,
  onProvinceChange,
  onWardChange,
}: PdpShippingSelectsProps) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
      <Select value={provinceCode || undefined} onValueChange={onProvinceChange}>
        <SelectTrigger
          aria-label="Chọn tỉnh/thành phố ước tính phí vận chuyển"
          className="h-10 w-full bg-card shadow-none"
        >
          <SelectValue placeholder="Tỉnh/thành phố" />
        </SelectTrigger>
        <SelectContent>
          {provinces.map((p) => (
            <SelectItem key={p.code} value={p.code}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={wardCode || undefined}
        onValueChange={onWardChange}
        disabled={!provinceCode || loadingWards}
      >
        <SelectTrigger
          aria-label="Chọn phường/xã ước tính phí vận chuyển"
          className="h-10 w-full bg-card shadow-none"
        >
          <SelectValue placeholder={loadingWards ? "Đang tải..." : "Phường/xã"} />
        </SelectTrigger>
        <SelectContent>
          {wards.map((w) => (
            <SelectItem key={w.code} value={w.code}>
              {w.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
