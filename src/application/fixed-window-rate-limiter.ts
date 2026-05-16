import type { Clock } from "./clock.js";
import type {
  ClientId,
  RateLimitDecision,
  RateLimiter,
  RateLimitPolicy
} from "../domain/rate-limit.js";
import type { FixedWindowRecord } from "../infrastructure/fixed-window-store.js";
import { FixedWindowStore } from "../infrastructure/fixed-window-store.js";

export class FixedWindowRateLimiter implements RateLimiter {
  private readonly store: FixedWindowStore;
  private readonly clock: Clock;

  public constructor(store: FixedWindowStore, clock: Clock) {
    this.store = store;
    this.clock = clock;
  }

  public async evaluate(clientId: ClientId, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    const now: number = this.clock.now();
    const existingRecord: FixedWindowRecord | undefined = this.store.get(clientId);

    if (existingRecord === undefined || this.hasWindowExpired(existingRecord, now, policy.windowMs)) {
      const freshRecord: FixedWindowRecord = {
        count: 1,
        windowStart: now
      };

      this.store.set(clientId, freshRecord);

      return {
        allowed: true,
        limit: policy.requestsPerWindow,
        remaining: Math.max(policy.requestsPerWindow - 1, 0),
        resetAt: now + policy.windowMs
      };
    }

    const updatedCount: number = existingRecord.count + 1;
    const updatedRecord: FixedWindowRecord = {
      count: updatedCount,
      windowStart: existingRecord.windowStart
    };

    this.store.set(clientId, updatedRecord);

    const allowed: boolean = updatedCount <= policy.requestsPerWindow;

    return {
      allowed,
      limit: policy.requestsPerWindow,
      remaining: allowed ? policy.requestsPerWindow - updatedCount : 0,
      resetAt: existingRecord.windowStart + policy.windowMs
    };
  }

  private hasWindowExpired(record: FixedWindowRecord, now: number, windowMs: number): boolean {
    return now - record.windowStart >= windowMs;
  }
}
