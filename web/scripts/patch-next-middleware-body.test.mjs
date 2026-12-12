// Run: cd web && npm run test:unit
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NEXT_SERVER_PATH, patchNextServerSource } from "./patch-next-middleware-body.mjs";

const UNPATCHED_SNIPPET = [
  "            } finally{",
  "                if (hasRequestBody) {",
  "                    requestData.body.finalize();",
  "                }",
  "            }",
].join("\n");

const PATCHED_SNIPPET = [
  "            } finally{",
  "                if (hasRequestBody) {",
  "                    await requestData.body.finalize();",
  "                }",
  "            }",
].join("\n");

describe("patchNextServerSource", () => {
  it("awaits a single unawaited requestData.body.finalize() call and preserves indentation", () => {
    const res = patchNextServerSource(UNPATCHED_SNIPPET);
    assert.equal(res.changed, true);
    assert.equal(res.content, PATCHED_SNIPPET);

    const tabSnippet =
      "\t\t\tif (hasRequestBody) {\n\t\t\t\trequestData.body.finalize();\n\t\t\t}\n";
    const tabRes = patchNextServerSource(tabSnippet);
    assert.equal(tabRes.changed, true);
    assert.equal(
      tabRes.content,
      "\t\t\tif (hasRequestBody) {\n\t\t\t\tawait requestData.body.finalize();\n\t\t\t}\n"
    );
  });

  it("is idempotent when run a second time on already-patched source", () => {
    const first = patchNextServerSource(UNPATCHED_SNIPPET);
    assert.equal(first.changed, true);

    const second = patchNextServerSource(first.content);
    assert.equal(second.changed, false);
    assert.equal(second.content, PATCHED_SNIPPET);
    assert.equal(second.content.includes("await await"), false);
  });

  it("throws a clear error when requestData.body.finalize() is missing", () => {
    assert.throws(
      () => patchNextServerSource("} finally { if (hasRequestBody) { cleanup(); } }"),
      /Could not find `requestData\.body\.finalize\(\);`/
    );
  });

  it("throws a clear error when more than one unawaited finalize() call is present", () => {
    const duplicated = `${UNPATCHED_SNIPPET}\n${UNPATCHED_SNIPPET}`;
    assert.throws(
      () => patchNextServerSource(duplicated),
      /Expected exactly 1 unawaited `requestData\.body\.finalize\(\);`.*found 2/
    );
  });
});

describe("installed Next.js next-server.js", () => {
  it("has awaited requestData.body.finalize() and no unawaited copy", () => {
    assert.equal(
      existsSync(NEXT_SERVER_PATH),
      true,
      `expected installed Next server file at ${NEXT_SERVER_PATH}`
    );

    const source = readFileSync(NEXT_SERVER_PATH, "utf8");
    const awaitedMatches = source.match(/\bawait\s+requestData\.body\.finalize\(\);/g) ?? [];
    const unawaitedMatches =
      source.match(/(?<![\w$.])(?<!\bawait\s+)requestData\.body\.finalize\(\);/g) ?? [];

    assert.equal(
      awaitedMatches.length,
      1,
      `expected 1 awaited requestData.body.finalize(); in ${NEXT_SERVER_PATH}, found ${awaitedMatches.length}`
    );
    assert.equal(
      unawaitedMatches.length,
      0,
      `expected 0 unawaited requestData.body.finalize(); in ${NEXT_SERVER_PATH}, found ${unawaitedMatches.length}`
    );

    const recheck = patchNextServerSource(source);
    assert.equal(recheck.changed, false);
  });
});
