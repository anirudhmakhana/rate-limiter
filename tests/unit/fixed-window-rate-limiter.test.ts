import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "../../src/application/fixed-window-rate-limiter.js";
import type { RateLimitPolicy } from "../../src/domain/rate-limit.js";
import { FixedWindowStore } from "../../src/infrastructure/fixed-window-store.js";
import { FakeClock } from "../helpers/fake-clock.js";

describe("FixedWindowRateLimiter", function fixedWindowRateLimiterSuite(): void {
  const policy: RateLimitPolicy = {
    requestsPerWindow: 2,
    windowMs: 60_000
  };

  it("allows requests until the fixed window limit is reached", async function testAllowsRequests(): Promise<void> {
    const store = new FixedWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new FixedWindowRateLimiter(store, clock);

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

  it("rejects requests that exceed the fixed window limit", async function testRejectsRequests(): Promise<void> {
    const store = new FixedWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new FixedWindowRateLimiter(store, clock);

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

  it("starts a new window after the old one expires", async function testWindowReset(): Promise<void> {
    const store = new FixedWindowStore();
    const clock = new FakeClock(1_000);
    const limiter = new FixedWindowRateLimiter(store, clock);

    await limiter.evaluate("client-a", policy);
    await limiter.evaluate("client-a", policy);
    clock.advanceBy(60_000);

    const decision = await limiter.evaluate("client-a", policy);

    expect(decision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetAt: 121_000
    });
  });
});
