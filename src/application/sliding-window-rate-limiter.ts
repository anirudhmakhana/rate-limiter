import type { Clock } from "./clock.js";
import type {
  ClientId,
  RateLimitDecision,
  RateLimiter,
  RateLimitPolicy
} from "../domain/rate-limit.js";
import { SlidingWindowStore } from "../infrastructure/sliding-window-store.js";

export class SlidingWindowRateLimiter implements RateLimiter {
  private readonly store: SlidingWindowStore;
  private readonly clock: Clock;

  public constructor(store: SlidingWindowStore, clock: Clock) {
    this.store = store;
    this.clock = clock;
  }

  public async evaluate(clientId: ClientId, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    const now: number = this.clock.now();
    const activeRequestTimestamps: number[] = this.getActiveRequestTimestamps(clientId, now, policy.windowMs);

    if (activeRequestTimestamps.length >= policy.requestsPerWindow) {
      this.store.set(clientId, activeRequestTimestamps);

      return {
        allowed: false,
        limit: policy.requestsPerWindow,
        remaining: 0,
        resetAt: this.resolveResetAt(activeRequestTimestamps, now, policy.windowMs)
      };
    }

    const updatedRequestTimestamps: number[] = [...activeRequestTimestamps, now];
    this.store.set(clientId, updatedRequestTimestamps);

    return {
      allowed: true,
      limit: policy.requestsPerWindow,
      remaining: policy.requestsPerWindow - updatedRequestTimestamps.length,
      resetAt: this.resolveResetAt(updatedRequestTimestamps, now, policy.windowMs)
    };
  }

  private getActiveRequestTimestamps(clientId: ClientId, now: number, windowMs: number): number[] {
    const cutoffTime: number = now - windowMs;
    const requestTimestamps: number[] = this.store.get(clientId) ?? [];

    return requestTimestamps.filter(function isInsideSlidingWindow(timestamp: number): boolean {
      return timestamp > cutoffTime;
    });
  }

  private resolveResetAt(requestTimestamps: number[], now: number, windowMs: number): number {
    const oldestTimestamp: number | undefined = requestTimestamps[0];

    if (oldestTimestamp === undefined) {
      return now + windowMs;
    }

    return oldestTimestamp + windowMs;
  }
}
