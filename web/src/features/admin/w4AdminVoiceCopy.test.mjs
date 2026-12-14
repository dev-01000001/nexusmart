// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/w4AdminVoiceCopy.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SECOND_PERSON_BAN_RE = /(^|[^\p{L}])bạn([^\p{L}]|$)/iu;

test("R6-ui-11: AdminPoliciesClient and AdminReconciliationClient do not address admins as 'bạn'", () => {
  const policiesSrc = readFileSync(resolve(__dirname, "AdminPoliciesClient.tsx"), "utf8");
  assert.equal(
    policiesSrc.includes("Tài khoản của bạn hiện chỉ có quyền xem"),
    false,
    "AdminPoliciesClient read-only alert must not use 'của bạn'"
  );
  const policiesOffending = policiesSrc
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && SECOND_PERSON_BAN_RE.test(line));
  assert.deepEqual(policiesOffending, []);

  const reconSrc = readFileSync(resolve(__dirname, "AdminReconciliationClient.tsx"), "utf8");
  assert.equal(
    reconSrc.includes("để bạn hoàn tiền hoặc gửi lại"),
    false,
    "AdminReconciliationClient awaiting_topup copy must not use 'bạn'"
  );
  const reconOffending = reconSrc
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && SECOND_PERSON_BAN_RE.test(line));
  assert.deepEqual(reconOffending, []);
});
