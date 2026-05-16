import type { RateLimitPolicy } from "../domain/rate-limit.js";

export const REDIS_SLIDING_WINDOW_DEFAULT_POLICY: RateLimitPolicy = {
  requestsPerWindow: 100,
  windowMs: 60_000
};
