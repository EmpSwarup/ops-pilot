import time
from uuid import UUID, uuid4

from redis.asyncio import Redis

from app.core.errors import AppError

_SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now_ms - window_ms)
local count = redis.call('ZCARD', key)
if count >= limit then
    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local retry_ms = window_ms
    if #oldest >= 2 then
        retry_ms = tonumber(oldest[2]) + window_ms - now_ms
    end
    local retry_after = math.max(1, math.ceil(retry_ms / 1000))
    return {0, retry_after}
end

redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms)
return {1, 0}
"""


class RateLimitService:
    WINDOW_MS = 60_000

    def __init__(self, redis: Redis) -> None:
        self.redis = redis

    async def check_api_key_limit(self, api_key_id: UUID, limit_per_min: int) -> None:
        now_ms = int(time.time() * 1000)
        member = f"{now_ms}:{uuid4().hex}"
        allowed, retry_after = await self.redis.eval(
            _SLIDING_WINDOW_LUA,
            1,
            f"rl:apikey:{api_key_id}",
            now_ms,
            self.WINDOW_MS,
            limit_per_min,
            member,
        )
        if not int(allowed):
            retry_secs = max(1, int(retry_after))
            raise AppError(
                429,
                "RATE_LIMIT_EXCEEDED",
                f"Project ingestion rate limit exceeded. Retry after {retry_secs}s.",
                headers={"Retry-After": str(retry_secs)},
            )
