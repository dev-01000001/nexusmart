# T22 — Web Push: one subscriber cannot open the circuit breaker for everyone, plus SSRF guards

Read `CHUNG.md` first. Group E of the security doc (`docs/research/on-dinh-dong-goi/kien-truc-bao-mat.md` §2.2 E) lists three Web Push issues in `services/notification/internal/push/webpush.go`. Another agy is editing `services/payment`, `services/order`, `tests/e2e` and `docs/contracts.md`: do not touch those.

## Bugs

1. **Shared circuit breaker (main bug).** `NewWebPushSender` creates a single `resilience.Executor` (`webpush.go:150`) for all endpoints. `Executor.record` (`internal/resilience/breaker.go:151-154`) counts every error that is not `NonRetryableError` as a failure.
   - Scenario: a buyer subscribes to push with an endpoint `https://<their-domain>/x` that always returns 503, or whose DNS resolves to an internal IP. The dial error `resolved to disallowed IP` is not NonRetryable.
   - The buyer then triggers notifications to themselves. After `CBMaxFailures` failures the breaker opens, and push to **every** user (FCM, Mozilla, Apple) is refused until `CBOpenTimeout`.
2. **`ips[0]`** (`webpush.go:527`): indexes the first element without checking that `LookupIPAddr` returned at least one address. Add a guard that returns an error.
3. **Missing IP ranges** in `isDisallowedPushIP` (`webpush.go:473`). Add the non-globally-reachable ranges that are still missing:
   - `192.0.0.0/24`, `192.0.2.0/24`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `240.0.0.0/4` (includes 255.255.255.255)
   - `100::/64`, `2001::/32` (Teredo), `2001:db8::/32`, `2002::/16` (6to4), `64:ff9b:1::/48`
   - Use a `netip.Prefix` list (`netip.MustParsePrefix`). Remember to `Unmap()` IPv4-mapped IPv6 addresses before checking.

## Required fix (smallest possible)

- **Breaker per endpoint origin** (`scheme://host`). Use a `map[string]*resilience.Executor` behind a mutex, created on demand with the same config.
  - Limit the map size: past a fixed number (e.g. 1024), clear the map, with a `ponytail:` comment naming that limit.
  - Do not add new config.
- **Disallowed IP at dial time** (the `ErrInvalidEndpoint` error in DialContext) becomes a NonRetryable error: no retry and no breaker failure count.
  - Check with `errors.Is(doErr, ErrInvalidEndpoint)` on the `client.Do` error, then wrap it as `NonRetryableError`.
- `CircuitState()` currently returns the state of the single breaker. Find who calls it (grep the whole repo).
  - If only tests use it, change it to take a host or remove it.
  - If production code uses it (health/metrics), keep a sensible meaning and state it in the report.
- Do not add a push-service domain allowlist (out of scope).

## Allowed to edit

- `services/notification/internal/push/` (code and tests). `services/notification/internal/resilience/` only if truly necessary, and explain why.

## Tests (write first, red then green)

- 2 subscriptions with 2 different hosts (`httptest` servers, `AllowLoopbackForTest` or the existing test approach in `webpush_test.go`).
  - Host A always returns 503 until its breaker opens; host B must still deliver successfully.
  - Before the fix this test is red.
- Dial into a disallowed IP (use the test pattern of `buildPushHTTPClient` with `allowLoopback=false`, a hostname that resolves to 127.0.0.1, e.g. `localhost.` or a fake resolver if one exists): the error is NonRetryable, there is exactly 1 attempt, and the breaker does not count a failure.
- Table test for `isDisallowedPushIP`: one address inside each new range → true; `8.8.8.8`, `2001:4860:4860::8888` → false; `::ffff:127.0.0.1` → true.
- Guard for `ips` being empty: if it is hard to test without a fake resolver, extract the "choose IP from the list" part into a small function and test that function.

## Checks

`cd services/notification && gofmt -l . && go vet ./... && golangci-lint run ./... && go test -race -count=1 ./...`

Task ID for the report: `t22-web-push-hardening`.
