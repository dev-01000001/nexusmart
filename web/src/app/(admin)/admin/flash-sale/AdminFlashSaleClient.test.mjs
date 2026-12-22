// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.test.mjs"
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WEB_SRC = resolve(__dirname, "../../../..");

const VIRTUAL_MODULES = {
  "virtual:react": `
    export default {};
    export function Suspense(props) { return props.children; }
    export function useCallback(fn) { return fn; }
    export function useEffect() {}
    export function useMemo(fn) { return fn(); }
    export function useRef(val) { return { current: val }; }
    export function useState(init) { return [typeof init === "function" ? init() : init, () => {}]; }
  `,
  "virtual:next-navigation": `
    export function useRouter() { return { refresh() {} }; }
  `,
  "virtual:lucide-react": `
    const Icon = () => null;
    export const AlertCircle = Icon;
    export const ArrowLeft = Icon;
    export const Info = Icon;
    export const Plus = Icon;
    export const RefreshCw = Icon;
    export const Search = Icon;
    export const Ticket = Icon;
    export const Zap = Icon;
  `,
  "virtual:components-app": `
    const Stub = () => null;
    export const DetailLayout = Stub;
    export const EmptyState = Stub;
    export const ErrorState = Stub;
    export const IndexRowCard = Stub;
    export const IndexTable = Stub;
    export const MetricStrip = Stub;
    export const Money = Stub;
    export const PageContainer = Stub;
    export const PageHeader = Stub;
    export const SaveBar = Stub;
    export const DiscardDialog = Stub;
    export const StatusBadge = Stub;
  `,
  "virtual:ui-stub": `
    const Stub = () => null;
    export const Alert = Stub;
    export const AlertDescription = Stub;
    export const Badge = Stub;
    export const Button = Stub;
    export const Card = Stub;
    export const CardContent = Stub;
    export const CardDescription = Stub;
    export const CardHeader = Stub;
    export const CardTitle = Stub;
    export const Checkbox = Stub;
    export const Field = Stub;
    export const FieldDescription = Stub;
    export const FieldError = Stub;
    export const FieldGroup = Stub;
    export const FieldLabel = Stub;
    export const Input = Stub;
    export const Separator = Stub;
    export const Sheet = Stub;
    export const SheetContent = Stub;
    export const SheetDescription = Stub;
    export const SheetHeader = Stub;
    export const SheetTitle = Stub;
    export const Table = Stub;
    export const TableBody = Stub;
    export const TableCell = Stub;
    export const TableHead = Stub;
    export const TableHeader = Stub;
    export const TableRow = Stub;
    export const Tabs = Stub;
    export const TabsContent = Stub;
    export const TabsList = Stub;
    export const TabsTrigger = Stub;
  `,
  "virtual:admin-state-gate": `
    export const AdminStateGate = () => null;
    export const AdminSuspenseFallback = () => null;
  `,
  "virtual:admin-shell": `
    export function useAdminContext() { return { user: { role: "admin" }, showToast() {} }; }
  `,
  "virtual:use-admin-shop-names": `
    export function useAdminShopNames() { return { shopNames: {}, getShopName: (id) => id || "" }; }
  `,
  "virtual:admin-ui-helpers": `
    const Stub = () => null;
    export const ConfirmActionDialog = Stub;
    export const DetailGrid = Stub;
    export const DetailItem = Stub;
    export const FilterSelect = Stub;
    export const TableLoadingSkeleton = Stub;
    export function flashItemStatusTone() { return "neutral"; }
    export function flashWindowStateTone() { return "neutral"; }
    export function pillToneToStatusTone() { return "neutral"; }
  `,
};

function resolveTsFile(basePath) {
  for (const candidate of [
    `${basePath}.ts`,
    `${basePath}.tsx`,
    resolve(basePath, "index.ts"),
    resolve(basePath, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react") return { shortCircuit: true, url: "virtual:react" };
    if (specifier === "next/navigation") {
      return { shortCircuit: true, url: "virtual:next-navigation" };
    }
    if (specifier === "lucide-react") return { shortCircuit: true, url: "virtual:lucide-react" };
    if (specifier === "@/components/app") {
      return { shortCircuit: true, url: "virtual:components-app" };
    }
    if (specifier.startsWith("@/components/ui/")) {
      return { shortCircuit: true, url: "virtual:ui-stub" };
    }
    if (specifier === "@/features/admin/AdminStateGate") {
      return { shortCircuit: true, url: "virtual:admin-state-gate" };
    }
    if (specifier === "@/features/admin/AdminShell") {
      return { shortCircuit: true, url: "virtual:admin-shell" };
    }
    if (specifier === "@/features/admin/useAdminShopNames") {
      return { shortCircuit: true, url: "virtual:use-admin-shop-names" };
    }
    if (specifier === "@/features/admin/config/adminUiHelpers") {
      return { shortCircuit: true, url: "virtual:admin-ui-helpers" };
    }
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsFile(resolve(WEB_SRC, specifier.slice(2)));
      if (resolved) return nextResolve(resolved, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsFile(resolve(parentDir, specifier));
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return { shortCircuit: true, format: "module", source: VIRTUAL_MODULES[url] };
    }
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const src = readFileSync(fileURLToPath(url), "utf8");
      const out = ts.transpileModule(src, {
        compilerOptions: {
          jsx: ts.JsxEmit.React,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ESNext,
        },
        fileName: fileURLToPath(url),
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

const mod = await import("./AdminFlashSaleClient.tsx");

const NOW = Date.parse("2026-12-12T10:00:00Z");

const ENDED_WINDOW = {
  id: "fs-ended",
  name: "Flash Sale 02/12",
  status: "ENDED",
  starts_at: "2026-12-02T05:00:00Z",
  ends_at: "2026-12-02T07:00:00Z",
  items: [],
};

const ENDED_BY_CLOCK_WINDOW = {
  id: "fs-ended-clock",
  name: "Flash Sale sáng nay",
  status: "ACTIVE",
  starts_at: "2026-12-12T06:00:00Z",
  ends_at: "2026-12-12T09:00:00Z",
  items: [],
};

const UPCOMING_WINDOW = {
  id: "fs-upcoming",
  name: "Flash Sale tối nay",
  status: "UPCOMING",
  starts_at: "2026-12-12T12:00:00Z",
  ends_at: "2026-12-12T14:00:00Z",
  items: [],
};

const ACTIVE_WINDOW = {
  id: "fs-active",
  name: "Flash Sale đang mở",
  status: "ACTIVE",
  starts_at: "2026-12-12T09:00:00Z",
  ends_at: "2026-12-12T11:00:00Z",
  items: [],
};

function makeSlot(id, status, shopId = "shop-bach-dang", extra = {}) {
  return {
    id,
    flash_sale_id: extra.flash_sale_id ?? "fs-ended",
    shop_id: shopId,
    sku_id: `sku-${id}`,
    flash_price_vnd: 99000,
    original_price_vnd: 150000,
    total_slots: 10,
    remaining_slots: 10,
    per_user_limit: 1,
    status,
    rejection_reason: "",
    created_at: "2026-12-02T01:00:00Z",
    ...extra,
  };
}

test("L-07: 28 PENDING slots in ended windows count as 0 actionable PENDING and move into ENDED read-only group", () => {
  assert.equal(
    typeof mod.computeAdminFlashSaleSlotCounts,
    "function",
    "AdminFlashSaleClient must export computeAdminFlashSaleSlotCounts"
  );
  assert.equal(
    typeof mod.filterAdminFlashSaleEntries,
    "function",
    "AdminFlashSaleClient must export filterAdminFlashSaleEntries"
  );

  const endedPendingEntries = Array.from({ length: 28 }, (_, idx) => ({
    flashSale: idx < 20 ? ENDED_WINDOW : ENDED_BY_CLOCK_WINDOW,
    item: makeSlot(`ended-p-${idx}`, "PENDING", "shop-bach-dang", {
      flash_sale_id: idx < 20 ? ENDED_WINDOW.id : ENDED_BY_CLOCK_WINDOW.id,
    }),
  }));

  const counts = mod.computeAdminFlashSaleSlotCounts(
    endedPendingEntries,
    [ENDED_WINDOW, ENDED_BY_CLOCK_WINDOW],
    NOW
  );
  assert.equal(counts.PENDING, 0, "ended-window PENDING slots must not count toward PENDING");
  assert.equal(counts.ENDED, 28, "ended-window slots must be counted in ENDED group");
  assert.equal(counts.all, 28);

  const pendingTabEntries = mod.filterAdminFlashSaleEntries(
    endedPendingEntries,
    "PENDING",
    "",
    NOW,
    (id) => id
  );
  assert.equal(
    pendingTabEntries.length,
    0,
    "PENDING tab must not list slots whose window has ended"
  );

  const endedTabEntries = mod.filterAdminFlashSaleEntries(
    endedPendingEntries,
    "ENDED",
    "",
    NOW,
    (id) => id
  );
  assert.equal(endedTabEntries.length, 28, "ENDED tab must list all 28 ended-window slots");
});

test("L-07: counts and tab filtering partition actionable PENDING, APPROVED, REJECTED, and ended-window slots cleanly", () => {
  const entries = [
    {
      flashSale: UPCOMING_WINDOW,
      item: makeSlot("up-pending", "PENDING", "shop-1", { flash_sale_id: UPCOMING_WINDOW.id }),
    },
    {
      flashSale: ACTIVE_WINDOW,
      item: makeSlot("act-pending", "PENDING", "shop-1", { flash_sale_id: ACTIVE_WINDOW.id }),
    },
    {
      flashSale: ACTIVE_WINDOW,
      item: makeSlot("act-approved", "APPROVED", "shop-1", { flash_sale_id: ACTIVE_WINDOW.id }),
    },
    {
      flashSale: UPCOMING_WINDOW,
      item: makeSlot("up-rejected", "REJECTED", "shop-1", { flash_sale_id: UPCOMING_WINDOW.id }),
    },
    {
      flashSale: ENDED_WINDOW,
      item: makeSlot("end-pending", "PENDING", "shop-bach-dang", {
        flash_sale_id: ENDED_WINDOW.id,
      }),
    },
    {
      flashSale: ENDED_WINDOW,
      item: makeSlot("end-approved", "APPROVED", "shop-bach-dang", {
        flash_sale_id: ENDED_WINDOW.id,
      }),
    },
    {
      flashSale: ENDED_BY_CLOCK_WINDOW,
      item: makeSlot("end-rejected", "REJECTED", "shop-bach-dang", {
        flash_sale_id: ENDED_BY_CLOCK_WINDOW.id,
      }),
    },
  ];

  const counts = mod.computeAdminFlashSaleSlotCounts(
    entries,
    [UPCOMING_WINDOW, ACTIVE_WINDOW, ENDED_WINDOW, ENDED_BY_CLOCK_WINDOW],
    NOW
  );
  assert.deepEqual(counts, {
    PENDING: 2,
    APPROVED: 1,
    REJECTED: 1,
    ENDED: 3,
    all: 7,
    live: 1,
  });

  const ids = (filter) =>
    mod
      .filterAdminFlashSaleEntries(entries, filter, "", NOW, (id) => id)
      .map((entry) => entry.item.id);

  assert.deepEqual(ids("PENDING"), ["up-pending", "act-pending"]);
  assert.deepEqual(ids("APPROVED"), ["act-approved"]);
  assert.deepEqual(ids("REJECTED"), ["up-rejected"]);
  assert.deepEqual(ids("ENDED"), ["end-pending", "end-approved", "end-rejected"]);
  assert.equal(ids("all").length, 7);
});
