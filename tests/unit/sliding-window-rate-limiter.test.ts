import { describe, expect, it } from "vitest";
import type { RateLimitPolicy } from "../../src/domain/rate-limit.js";
import { SlidingWindowRateLimiter } from "../../src/application/sliding-window-rate-limiter.js";
import { SlidingWindowStore } from "../../src/infrastructure/sliding-window-store.js";
import { FakeClock } from "../helpers/fake-clock.js";

describe("SlidingWindowRateLimiter", function slidingWindowRateLimiterSuite(): void {
  const policy: RateLimitPolicy = {
    requestsPerWindow: 2,
    windowMs: 60_000
  };

  it("allows requests until the sliding window limit is reached", async function testAllowsRequests(): Promise<void> {
    const store = new SlidingWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new SlidingWindowRateLimiter(store, clock);

    const firstDecision = await limiter.evaluate("client-a", policy);
    const secondDecision = await limiter.evaluate("client-a", policy);

    expect(firstDecision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetAt: 61_000
    });
    expect(secondDecision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetAt: 61_000
    });
  });

  it("rejects requests that exceed the sliding window limit", async function testRejectsRequests(): Promise<void> {
    const store = new SlidingWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new SlidingWindowRateLimiter(store, clock);

    await limiter.evaluate("client-a", policy);
    await limiter.evaluate("client-a", policy);
    const thirdDecision = await limiter.evaluate("client-a", policy);

    expect(thirdDecision).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetAt: 61_000
    });
  });

  it("drops timestamps that are older than the sliding window", async function testTrimsOldRequests(): Promise<void> {
    const store = new SlidingWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new SlidingWindowRateLimiter(store, clock);

    await limiter.evaluate("client-a", policy);
    clock.advanceBy(30_000);
    await limiter.evaluate("client-a", policy);
    clock.advanceBy(31_000);

    const decision = await limiter.evaluate("client-a", policy);

    expect(decision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetAt: 91_000
    });
    expect(store.get("client-a")).toEqual([31_000, 62_000]);
  });

  it("counts only requests from the last window instead of resetting by bucket", async function testSlidingBehavior(): Promise<void> {
    const store = new SlidingWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new SlidingWindowRateLimiter(store, clock);

    await limiter.evaluate("client-a", policy);
    clock.advanceBy(59_000);
    await limiter.evaluate("client-a", policy);
    clock.advanceBy(2_000);
    const decision = await limiter.evaluate("client-a", policy);

    expect(decision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetAt: 120_000
    });
    expect(store.get("client-a")).toEqual([60_000, 62_000]);
  });
});
