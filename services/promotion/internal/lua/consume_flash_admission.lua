-- Single-use atomic consumption of a flash sale queue admission token (UC-B16).
-- KEYS[1] = promo:fsq:<flash_sale_id>:admit:<user_id>
-- ARGV[1] = sha256 hex digest of caller's admission_token

local stored = redis.call("GET", KEYS[1])
if not stored then
  return { "INVALID" }
end
if stored ~= ARGV[1] then
  return { "INVALID" }
end
redis.call("DEL", KEYS[1])
return { "CONSUMED" }
