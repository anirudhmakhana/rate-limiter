import { randomUUID } from "node:crypto";
import type { Clock } from "./clock.js";
import {
  RateLimiterUnavailableError,
  type ClientId,
  type RateLimitDecision,
  type RateLimiter,
  type RateLimitPolicy
} from "../domain/rate-limit.js";
import { RedisSlidingWindowStore } from "../infrastructure/redis-sliding-window-store.js";

export class RedisSlidingWindowRateLimiter implements RateLimiter {
  private readonly store: RedisSlidingWindowStore;
  private readonly clock: Clock;
  private readonly maxTransactionRetries: number;

  public constructor(
    store: RedisSlidingWindowStore,
    clock: Clock,
    maxTransactionRetries: number = 5
  ) {
    this.store = store;
    this.clock = clock;
    this.maxTransactionRetries = maxTransactionRetries;
  }

  public async evaluate(clientId: ClientId, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    const now: number = this.clock.now();
    const cutoffTime: number = now - policy.windowMs;
    const requestMember: string = this.createRequestMember(now);

    for (let attempt: number = 0; attempt < this.maxTransactionRetries; attempt += 1) {
      try {
        await this.store.watch(clientId);
        await this.store.removeOlderThan(clientId, cutoffTime);

        const activeRequestCount: number = await this.store.count(clientId);
        const oldestTimestamp: number | undefined = await this.store.getOldestTimestamp(clientId);

        if (activeRequestCount >= policy.requestsPerWindow) {
          await this.store.unwatch();

          return {
            allowed: false,
            limit: policy.requestsPerWindow,
            remaining: 0,
            resetAt: this.resolveResetAt(oldestTimestamp, now, policy.windowMs)
          };
        }

        const committed: boolean = await this.store.appendRequest(
          clientId,
          now,
          requestMember,
          policy.windowMs
        );

        if (!committed) {
          continue;
        }

        return {
          allowed: true,
          limit: policy.requestsPerWindow,
          remaining: policy.requestsPerWindow - (activeRequestCount + 1),
          resetAt: this.resolveResetAt(oldestTimestamp, now, policy.windowMs)
        };
      } catch (_error: unknown) {
        await this.safelyUnwatch();
        throw new RateLimiterUnavailableError("Redis-backed rate limiter is unavailable");
      }
    }

    throw new RateLimiterUnavailableError(
      "Redis-backed rate limiter could not complete due to concurrent updates"
    );
  }

  private createRequestMember(timestamp: number): string {
    return `${timestamp}:${randomUUID()}`;
  }

  private resolveResetAt(oldestTimestamp: number | undefined, now: number, windowMs: number): number {
    if (oldestTimestamp === undefined) {
      return now + windowMs;
    }

    return oldestTimestamp + windowMs;
  }

  private async safelyUnwatch(): Promise<void> {
    try {
      await this.store.unwatch();
    } catch (_error: unknown) {
      return;
    }
  }
}
