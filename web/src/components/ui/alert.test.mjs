// Unit tests for AlertTitle and AlertDescription layout classes so long titles wrap cleanly
// and mixed text + inline elements (e.g. <strong>, <Link>) stay on a single block flow.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/components/ui/alert.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const alertSrc = readFileSync(resolve(dir, "alert.tsx"), "utf8");

function extractAlertSlotBaseClasses(source, fnName) {
  const fnStart = source.indexOf(`function ${fnName}`);
  assert.ok(fnStart >= 0, `alert.tsx must define function ${fnName}`);
  const nextFn = source.indexOf("\nfunction ", fnStart + 1);
  const fnBody = nextFn >= 0 ? source.slice(fnStart, nextFn) : source.slice(fnStart);
  const match = fnBody.match(/className=\{cn\(\s*["']([^"']+)["']\s*,\s*className\s*\)\}/);
  assert.ok(match, `${fnName} must pass its base class string and className to cn()`);
  return match[1].trim().split(/\s+/);
}

test("AlertTitle wraps long titles without line-clamp-1, keeping col-start-2 and typography tokens", () => {
  const tokens = extractAlertSlotBaseClasses(alertSrc, "AlertTitle");

  assert.equal(
    tokens.includes("line-clamp-1"),
    false,
    "AlertTitle must not use line-clamp-1 (truncates long titles with ellipsis at 390px)"
  );
  assert.ok(
    tokens.includes("col-start-2"),
    "AlertTitle must keep col-start-2 to align beside the Alert icon"
  );
  assert.ok(tokens.includes("min-h-4"), "AlertTitle must keep min-h-4");
  assert.ok(tokens.includes("font-semibold"), "AlertTitle must keep font-semibold");
  assert.ok(tokens.includes("tracking-tight"), "AlertTitle must keep tracking-tight");
});

test("AlertDescription uses block space-y-1 flow without grid or justify-items-start, keeping col-start-2", () => {
  const tokens = extractAlertSlotBaseClasses(alertSrc, "AlertDescription");

  assert.equal(
    tokens.includes("grid"),
    false,
    "AlertDescription must not use grid (breaks inline text + <strong>/<Link> across lines)"
  );
  assert.equal(
    tokens.includes("justify-items-start"),
    false,
    "AlertDescription must not use justify-items-start"
  );
  assert.equal(tokens.includes("gap-1"), false, "AlertDescription must not keep grid gap-1");

  assert.ok(
    tokens.includes("col-start-2"),
    "AlertDescription must keep col-start-2 to align under AlertTitle beside the Alert icon"
  );
  assert.ok(tokens.includes("space-y-1"), "AlertDescription must use block space-y-1 spacing");
  assert.ok(tokens.includes("text-sm"), "AlertDescription must keep text-sm");
  assert.ok(
    tokens.includes("text-muted-foreground"),
    "AlertDescription must keep text-muted-foreground"
  );
  assert.ok(
    tokens.includes("[&_p]:leading-relaxed"),
    "AlertDescription must keep [&_p]:leading-relaxed"
  );
});
