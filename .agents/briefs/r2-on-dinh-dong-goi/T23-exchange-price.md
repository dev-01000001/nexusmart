# T23 — Block exchanges to a more expensive variant

Read `CHUNG.md` first. Security group E (`docs/research/on-dinh-dong-goi/kien-truc-bao-mat.md` §2.2 E).

## Bug

`services/order/internal/service/returns.go` `validateExchangeSKU` (around line 1995) only checks that the SKU exists, is active, belongs to the same shop, belongs to the same product as the original order, and has stock. It does not compare prices.

- Scenario: the buyer bought the 256 GB variant at 10,000,000₫ and requests an exchange to the 1 TB variant at 15,000,000₫ of the same product.
- The seller's UI only shows the variant name, no price (`web/src/features/seller/sellerReturnExchangeHelpers.ts`). If the seller approves, the system creates a 0₫ replacement order and the buyer gets a free upgrade.

The function is called both when the buyer creates the request (around line 295, `checkStock=false`) and when it is executed (around line 2106, including seller/admin overrides via `exchange_sku_id`). Put the check inside this function so every path goes through it.

## Rule

Allow the exchange when the **current** price of the target SKU (`GetPriceVnd()`) ≤ the larger of:

- the `UnitPriceVND` paid for the order items of the same product, and
- the current price of the SKUs originally bought.

Fetch those SKUs in the same `GetSKUsBatch` call already in place (add their ids to `SkuIds`).

If it fails, return `FailedPrecondition` with the message: `EXCHANGE_PRICE_HIGHER: Phân loại muốn đổi có giá cao hơn phân loại đã mua. Vui lòng chọn phân loại cùng giá hoặc chuyển sang trả hàng hoàn tiền.`

- Check the "phân loại" (variant) and "trả hàng hoàn tiền" (return for refund) wording against `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- Use the glossary term if it differs.

## Allowed to edit

- `services/order/internal/service/` (code and tests).
- `services/gateway/internal/httpx/response.go`: add `EXCHANGE_PRICE_HIGHER` to the FailedPrecondition list next to `EXCHANGE_OUT_OF_STOCK` (409), with a test case in the existing errors test.
- `web/src/lib/server/error-map.ts`: Vietnamese message for `EXCHANGE_PRICE_HIGHER`, with a test in the existing error-map test file.
- `docs/contracts.md`: only the returns/exchange line mentioning `EXCHANGE_OUT_OF_STOCK`. Add the new code there.
- **Do not edit** `web/src/features/` (owned by another session) or `tests/e2e`. Grep `tests/e2e` and `tests/e2e-web` for any test that exchanges to a more expensive SKU. If one exists, list it in the report so the manager can handle it; do not edit it.

## Tests (write first, red then green)

- Exchange to a more expensive SKU → `EXCHANGE_PRICE_HIGHER`, on both the create-request path and the seller-execution path with an override.
- Same price → OK. Cheaper → OK.
- The original SKU was bought at a flash-sale price below `UnitPriceVND`: the comparison uses `UnitPriceVND` (list price), not `EffectiveUnitPriceVND`.
- The shop raised the price of every variant after purchase: exchanging to a variant at the same new price as the original SKU → OK.

## Checks

- `cd services/order && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...`
- The gateway httpx test.
- `cd web && node --test src/lib/server/error-map*.test.mjs` plus `npm run lint` / `npm run format:check`.

Task ID for the report: `t23-exchange-price`.
