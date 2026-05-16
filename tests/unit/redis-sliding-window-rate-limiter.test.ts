import { describe, expect, it } from "vitest";
import { RedisSlidingWindowRateLimiter } from "../../src/application/redis-sliding-window-rate-limiter.js";
import { RateLimiterUnavailableError, type RateLimitPolicy } from "../../src/domain/rate-limit.js";
import { RedisSlidingWindowStore } from "../../src/infrastructure/redis-sliding-window-store.js";
import { FakeClock } from "../helpers/fake-clock.js";
import { FakeRedisClient } from "../helpers/fake-redis-client.js";
import { FailingRedisClient } from "../helpers/failing-redis-client.js";

describe("RedisSlidingWindowRateLimiter", function redisSlidingWindowRateLimiterSuite(): void {
  const policy: RateLimitPolicy = {
    requestsPerWindow: 2,
    windowMs: 60_000
  };

  it("allows requests until the sliding window limit is reached", async function testAllowsRequests(): Promise<void> {
    const redisClient = new FakeRedisClient();
    const store = new RedisSlidingWindowStore(redisClient);
    const clock = new FakeClock(1_000);
    const limiter = new RedisSlidingWindowRateLimiter(store, clock);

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
    expect(redisClient.getScores("rate_limit:client-a")).toEqual([1_000, 1_000]);
  });

  it("rejects requests that exceed the sliding window limit", async function testRejectsRequests(): Promise<void> {
    const redisClient = new FakeRedisClient();
    const store = new RedisSlidingWindowStore(redisClient);
    const clock = new FakeClock(1_000);
    const limiter = new RedisSlidingWindowRateLimiter(store, clock);

    await limiter.evaluate("client-a", policy);
    await limiter.evaluate("client-a", policy);
    const thirdDecision = await limiter.evaluate("client-a", policy);

    expect(thirdDecision).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetAt: 61_000
    });
    expect(redisClient.getMembers("rate_limit:client-a")).toHaveLength(2);
  });

  it("drops timestamps that are older than the sliding window", async function testTrimsOldRequests(): Promise<void> {
    const redisClient = new FakeRedisClient();
    const store = new RedisSlidingWindowStore(redisClient);
    const clock = new FakeClock(1_000);
    const limiter = new RedisSlidingWindowRateLimiter(store, clock);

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
    expect(redisClient.getScores("rate_limit:client-a")).toEqual([31_000, 62_000]);
  });

  it("retries when exec aborts due to a watched-key conflict", async function testRetriesExecAbort(): Promise<void> {
    const redisClient = new FakeRedisClient();
    redisClient.scheduleExecAbort();
    const store = new RedisSlidingWindowStore(redisClient);
    const clock = new FakeClock(1_000);
    const limiter = new RedisSlidingWindowRateLimiter(store, clock);

    const decision = await limiter.evaluate("client-a", policy);

    expect(decision).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetAt: 61_000
    });
    expect(redisClient.getMembers("rate_limit:client-a")).toHaveLength(1);
  });

  it("throws a service error when Redis commands fail", async function testRedisFailure(): Promise<void> {
    const store = new RedisSlidingWindowStore(new FailingRedisClient(new Error("Redis down")));
    const clock = new FakeClock(1_000);
    const limiter = new RedisSlidingWindowRateLimiter(store, clock);

    await expect(limiter.evaluate("client-a", policy)).rejects.toBeInstanceOf(
      RateLimiterUnavailableError
    );
  });
});
