import React from "react";
import Link from "next/link";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { SeoCheck } from "./seoHelpers";

export function SeoChecklistCard({ checks }: { checks: SeoCheck[] }) {
  const passed = checks.filter((check) => check.ok).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Kiểm tra SEO</CardTitle>
        <CardDescription className="tabular-nums">
          {passed === checks.length
            ? "Website đã đạt mọi mục."
            : `Đạt ${passed}/${checks.length} mục.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {checks.map((check) => (
            <li key={check.id} className="flex items-start gap-2.5 text-sm">
              {check.ok ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand" aria-label="Đạt" />
              ) : (
                <CircleAlert
                  className="mt-0.5 size-4 shrink-0 text-badge-warning-ink"
                  aria-label="Cần làm"
                />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className={check.ok ? "text-muted-foreground" : "font-medium text-foreground"}>
                  {check.label}
                </p>
                {check.ok ? null : <p className="text-xs text-muted-foreground">{check.todo}</p>}
                {!check.ok && check.links ? (
                  <ul className="space-y-0.5">
                    {check.links.map((link) => (
                      <li key={link.href} className="truncate text-xs">
                        <Link href={link.href} className="font-medium text-brand hover:underline">
                          {link.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
