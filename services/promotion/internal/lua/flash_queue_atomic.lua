-- Atomic flash sale waiting queue (UC-B16).
-- KEYS[1] = promo:fsq:<flash_sale_id>:zset       (ZSET: member=user_id, score=joined_at_ms*1000+seq%1000)
-- KEYS[2] = promo:fsq:<flash_sale_id>:hb         (ZSET: member=user_id, score=last_seen_ms)
-- KEYS[3] = promo:fsq:<flash_sale_id>:rate       (HASH: tokens [milli-tokens], last_ms)
-- KEYS[4] = promo:fsq:<flash_sale_id>:seq        (STRING: monotonic tie-breaker)
-- KEYS[5] = promo:fsq:<flash_sale_id>:admit:<uid> (STRING: sha256(token), PX admission_ttl_ms <= 120000)
--
-- ARGV[1] = mode ("join" | "status")
-- ARGV[2] = user_id
-- ARGV[3] = now_ms
-- ARGV[4] = admit_per_sec (>= 1)
-- ARGV[5] = max_size (>= 1)
-- ARGV[6] = admission_ttl_ms (1000..120000)
-- ARGV[7] = queue_ttl_ms
-- ARGV[8] = stale_timeout_ms
-- ARGV[9] = token_hash (64-char sha256 hex)

local mode = ARGV[1]
local user_id = ARGV[2]
local now_ms = tonumber(ARGV[3]) or 0
local admit_per_sec = tonumber(ARGV[4]) or 1
local max_size = tonumber(ARGV[5]) or 10000
local admission_ttl_ms = tonumber(ARGV[6]) or 120000
local queue_ttl_ms = tonumber(ARGV[7]) or 3600000
local stale_timeout_ms = tonumber(ARGV[8]) or 60000
local token_hash = ARGV[9] or ""

if admit_per_sec < 1 then
  admit_per_sec = 1
end
if max_size < 1 then
  max_size = 1
end
if admission_ttl_ms < 1000 then
  admission_ttl_ms = 1000
elseif admission_ttl_ms > 120000 then
  admission_ttl_ms = 120000
end
if queue_ttl_ms < admission_ttl_ms then
  queue_ttl_ms = admission_ttl_ms
end

-- 1. If the user already holds a valid live admission token:
--    - mode == "join": rotate to token_hash while preserving remaining PTTL (UC-B16).
--    - mode == "status": preserve existing token without issuing a new one.
local existing_admit = redis.call("GET", KEYS[5])
if existing_admit then
  local pttl = tonumber(redis.call("PTTL", KEYS[5])) or 0
  if pttl > 0 then
    local waiting = tonumber(redis.call("ZCARD", KEYS[1])) or 0
    if mode == "join" and token_hash ~= "" then
      redis.call("SET", KEYS[5], token_hash, "PX", pttl)
      return { "ADMITTED", tostring(pttl), tostring(waiting) }
    end
    return { "ALREADY_ADMITTED", tostring(pttl), tostring(waiting) }
  end
end

-- 2. Bounded eviction of abandoned waiters whose heartbeat exceeded stale_timeout_ms.
if stale_timeout_ms > 0 then
  local cutoff = now_ms - stale_timeout_ms
  local stale = redis.call("ZRANGEBYSCORE", KEYS[2], "-inf", cutoff, "LIMIT", 0, 50)
  for i = 1, #stale do
    redis.call("ZREM", KEYS[1], stale[i])
    redis.call("ZREM", KEYS[2], stale[i])
  end
end

-- 3. Refill admission token bucket (integer milli-tokens: 1000 = 1 admission slot).
local waiting_before = tonumber(redis.call("ZCARD", KEYS[1])) or 0
local burst_cap = admit_per_sec * 1000
local backlog_cap = burst_cap
if waiting_before > 0 then
  local wanted = waiting_before * 1000
  local max_backlog_cap = admit_per_sec * 120000
  if wanted > max_backlog_cap then
    wanted = max_backlog_cap
  end
  if wanted > backlog_cap then
    backlog_cap = wanted
  end
end

local raw_tokens = redis.call("HGET", KEYS[3], "tokens")
local raw_last = redis.call("HGET", KEYS[3], "last_ms")
local tokens = burst_cap
if raw_tokens and raw_last then
  tokens = tonumber(raw_tokens) or 0
  local last_ms = tonumber(raw_last) or now_ms
  local elapsed = now_ms - last_ms
  if elapsed > 0 then
    tokens = tokens + (elapsed * admit_per_sec)
  end
  if tokens > backlog_cap then
    tokens = backlog_cap
  end
  if tokens < 0 then
    tokens = 0
  end
end
local available_slots = math.floor(tokens / 1000)

local rank = redis.call("ZRANK", KEYS[1], user_id)

if mode == "status" then
  if not rank then
    return { "NOT_IN_QUEUE", "0", tostring(waiting_before) }
  end
  redis.call("ZADD", KEYS[2], now_ms, user_id)
  redis.call("PEXPIRE", KEYS[2], queue_ttl_ms)
else
  -- mode == "join"
  if not rank then
    if waiting_before == 0 and available_slots >= 1 then
      tokens = tokens - 1000
      redis.call("HSET", KEYS[3], "tokens", tostring(tokens), "last_ms", tostring(now_ms))
      redis.call("PEXPIRE", KEYS[3], queue_ttl_ms)
      redis.call("SET", KEYS[5], token_hash, "PX", admission_ttl_ms)
      return { "ADMITTED", tostring(admission_ttl_ms), "0" }
    end
    if waiting_before >= max_size then
      return { "QUEUE_FULL", "0", tostring(waiting_before) }
    end
    local seq = tonumber(redis.call("INCR", KEYS[4])) or 1
    local score = now_ms * 1000 + (seq % 1000)
    redis.call("ZADD", KEYS[1], score, user_id)
    redis.call("PEXPIRE", KEYS[1], queue_ttl_ms)
    redis.call("PEXPIRE", KEYS[4], queue_ttl_ms)
    redis.call("ZADD", KEYS[2], now_ms, user_id)
    redis.call("PEXPIRE", KEYS[2], queue_ttl_ms)
    rank = redis.call("ZRANK", KEYS[1], user_id)
    waiting_before = tonumber(redis.call("ZCARD", KEYS[1])) or (waiting_before + 1)
  else
    -- Already in queue: keep original join position, only refresh heartbeat.
    redis.call("ZADD", KEYS[2], now_ms, user_id)
    redis.call("PEXPIRE", KEYS[2], queue_ttl_ms)
  end
end

rank = tonumber(rank)
if rank < available_slots then
  redis.call("ZREM", KEYS[1], user_id)
  redis.call("ZREM", KEYS[2], user_id)
  tokens = tokens - 1000
  local waiting_after = tonumber(redis.call("ZCARD", KEYS[1])) or 0
  if waiting_after == 0 and tokens > burst_cap then
    tokens = burst_cap
  end
  redis.call("HSET", KEYS[3], "tokens", tostring(tokens), "last_ms", tostring(now_ms))
  redis.call("PEXPIRE", KEYS[3], queue_ttl_ms)
  redis.call("SET", KEYS[5], token_hash, "PX", admission_ttl_ms)
  return { "ADMITTED", tostring(admission_ttl_ms), tostring(waiting_after) }
end

redis.call("HSET", KEYS[3], "tokens", tostring(tokens), "last_ms", tostring(now_ms))
redis.call("PEXPIRE", KEYS[3], queue_ttl_ms)

local position = rank + 1
local needed_milli = position * 1000 - tokens
if needed_milli < 0 then
  needed_milli = 0
end
local wait_ms = math.ceil(needed_milli / admit_per_sec)
if wait_ms < 500 then
  wait_ms = 500
elseif wait_ms > 5000 then
  wait_ms = 5000
end
return { "WAITING", tostring(position), tostring(waiting_before), tostring(wait_ms) }
