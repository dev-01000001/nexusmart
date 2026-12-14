// Run: cd web && npm run test:unit
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  NEXT_REACT_DOM_CLIENT_PATHS,
  patchReactReplayHydrationSource,
} from "./patch-next-react-replay-hydration.mjs";

const UNPATCHED_PROD_SNIPPET = [
  "    case 5:",
  "      resetHooksOnUnwind(next);",
  "    default:",
  "      unwindInterruptedWork(current, next),",
  "        (next = workInProgress =",
  "          resetWorkInProgress(next, entangledRenderLanes)),",
  "        (next = beginWork(current, next, entangledRenderLanes));",
].join("\n");

const PATCHED_PROD_SNIPPET = [
  "    case 5:",
  "      resetHooksOnUnwind(next);",
  "      var fiber = next;",
  "      fiber === hydrationParentFiber &&",
  "        (isHydrating",
  "          ? (popToNextHostParent(fiber),",
  "            5 === fiber.tag &&",
  "              null != fiber.stateNode &&",
  "              (nextHydratableInstance = fiber.stateNode))",
  "          : (popToNextHostParent(fiber), (isHydrating = !0)));",
  "    default:",
  "      unwindInterruptedWork(current, next),",
  "        (next = workInProgress =",
  "          resetWorkInProgress(next, entangledRenderLanes)),",
  "        (next = beginWork(current, next, entangledRenderLanes));",
].join("\n");

const UNPATCHED_DEV_SNIPPET = [
  "        case 5:",
  "          resetHooksOnUnwind(unitOfWork);",
  "        default:",
  "          unwindInterruptedWork(current, unitOfWork),",
  "            (unitOfWork = workInProgress =",
  "              resetWorkInProgress(unitOfWork, entangledRenderLanes)),",
  "            (current = beginWork(current, unitOfWork, entangledRenderLanes));",
].join("\n");

const PATCHED_DEV_SNIPPET = [
  "        case 5:",
  "          resetHooksOnUnwind(unitOfWork);",
  "          var fiber = unitOfWork;",
  "          fiber === hydrationParentFiber &&",
  "            (isHydrating",
  "              ? (popToNextHostParent(fiber),",
  "                5 === fiber.tag &&",
  "                  null != fiber.stateNode &&",
  "                  (nextHydratableInstance = fiber.stateNode))",
  "              : (popToNextHostParent(fiber), (isHydrating = !0)));",
  "        default:",
  "          unwindInterruptedWork(current, unitOfWork),",
  "            (unitOfWork = workInProgress =",
  "              resetWorkInProgress(unitOfWork, entangledRenderLanes)),",
  "            (current = beginWork(current, unitOfWork, entangledRenderLanes));",
].join("\n");

describe("patchReactReplayHydrationSource", () => {
  it("inserts the exact React 19.3.1 hydration cursor rewind block for production/profiling (`next`)", () => {
    const res = patchReactReplayHydrationSource(UNPATCHED_PROD_SNIPPET);
    assert.equal(res.changed, true);
    assert.equal(res.fiberVar, "next");
    assert.equal(res.content, PATCHED_PROD_SNIPPET);
  });

  it("inserts the exact React 19.3.1 hydration cursor rewind block for development (`unitOfWork`)", () => {
    const res = patchReactReplayHydrationSource(UNPATCHED_DEV_SNIPPET);
    assert.equal(res.changed, true);
    assert.equal(res.fiberVar, "unitOfWork");
    assert.equal(res.content, PATCHED_DEV_SNIPPET);
  });

  it("is idempotent when run a second time on already-patched source and does not duplicate the block", () => {
    for (const [unpatched, expected] of [
      [UNPATCHED_PROD_SNIPPET, PATCHED_PROD_SNIPPET],
      [UNPATCHED_DEV_SNIPPET, PATCHED_DEV_SNIPPET],
    ]) {
      const first = patchReactReplayHydrationSource(unpatched);
      assert.equal(first.changed, true);
      assert.equal(first.content, expected);

      const second = patchReactReplayHydrationSource(first.content);
      assert.equal(second.changed, false);
      assert.equal(second.content, expected);
      assert.equal((second.content.match(/hydrationParentFiber/g) ?? []).length, 1);
    }
  });

  it("skips cleanly when an upgraded React build already contains the upstream case 5 hydration rewind", () => {
    const upstreamVariant = [
      "    case 5:",
      "      resetHooksOnUnwind(next);",
      "      next === hydrationParentFiber &&",
      "        (isHydrating",
      "          ? (popToNextHostParent(next), null != next.stateNode && (nextHydratableInstance = next.stateNode))",
      "          : (popToNextHostParent(next), (isHydrating = !0)));",
      "    default:",
      "      unwindInterruptedWork(current, next),",
      "        (next = workInProgress = resetWorkInProgress(next, entangledRenderLanes));",
    ].join("\n");

    const res = patchReactReplayHydrationSource(upstreamVariant);
    assert.equal(res.changed, false);
    assert.equal(res.content, upstreamVariant);
  });

  it("throws a clear error when the replayBeginWork case 5 block is missing", () => {
    assert.throws(
      () => patchReactReplayHydrationSource("switch (x.tag) { case 5: break; default: break; }"),
      /Could not find replayBeginWork `case 5:`/
    );
  });

  it("throws a clear error when multiple unpatched replayBeginWork case 5 blocks are present", () => {
    const duplicated = `${UNPATCHED_PROD_SNIPPET}\n${UNPATCHED_PROD_SNIPPET}`;
    assert.throws(
      () => patchReactReplayHydrationSource(duplicated),
      /Expected exactly 1 unpatched replayBeginWork `case 5:`.*found 2/
    );
  });
});

describe("installed Next.js compiled react-dom client files", () => {
  it("all 4 client/profiling bundles have the case 5 hydration cursor rewind block and are idempotent", () => {
    assert.equal(NEXT_REACT_DOM_CLIENT_PATHS.length, 4);

    for (const filePath of NEXT_REACT_DOM_CLIENT_PATHS) {
      assert.equal(
        existsSync(filePath),
        true,
        `expected installed Next compiled react-dom file at ${filePath}`
      );

      const source = readFileSync(filePath, "utf8");
      const recheck = patchReactReplayHydrationSource(source, filePath);
      assert.equal(
        recheck.changed,
        false,
        `expected ${filePath} to already be patched by postinstall`
      );
      assert.match(
        source,
        /case 5:\r?\n[ \t]*resetHooksOnUnwind\((?:next|unitOfWork)\);\r?\n[ \t]*var fiber = (?:next|unitOfWork);\r?\n[ \t]*fiber === hydrationParentFiber &&[\s\S]{1,400}?nextHydratableInstance = fiber\.stateNode[\s\S]{1,150}?\r?\n[ \t]*default:/
      );
    }
  });
});
