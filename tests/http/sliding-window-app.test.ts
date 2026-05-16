import { describe, expect, it } from "vitest";
import request from "supertest";
import { StaticPolicyResolver } from "../../src/application/policy-resolver.js";
import { SlidingWindowRateLimiter } from "../../src/application/sliding-window-rate-limiter.js";
import type { RateLimitPolicy } from "../../src/domain/rate-limit.js";
import { SlidingWindowStore } from "../../src/infrastructure/sliding-window-store.js";
import { buildRateLimitedApp } from "../../src/interfaces/http/build-rate-limited-app.js";
import { FakeClock } from "../helpers/fake-clock.js";

function createTestApp(policy: RateLimitPolicy, initialTime: number = 1_000) {
  const store = new SlidingWindowStore();
  const clock = new FakeClock(initialTime);
  const limiter = new SlidingWindowRateLimiter(store, clock);
  const policyResolver = new StaticPolicyResolver(policy);

  return buildRateLimitedApp({
    serviceName: "test-sliding-window-app",
    rateLimiter: limiter,
    policyResolver
  });
}

describe("Sliding-window HTTP app", function slidingWindowHttpAppSuite(): void {
  it("returns rate limit headers on successful requests", async function testHeaders(): Promise<void> {
    const app = createTestApp({
      requestsPerWindow: 2,
      windowMs: 60_000
    });

    const response = await request(app).get("/resource").set("x-client-id", "client-a");

    expect(response.status).toBe(200);
    expect(response.headers["x-ratelimit-limit"]).toBe("2");
    expect(response.headers["x-ratelimit-remaining"]).toBe("1");
    expect(response.headers["x-ratelimit-reset"]).toBe("61");
  });

  it("returns 429 when the sliding window limit is exceeded", async function testTooManyRequests(): Promise<void> {
    const app = createTestApp({
      requestsPerWindow: 2,
      windowMs: 60_000
    });

    await request(app).get("/resource").set("x-client-id", "client-a");
    await request(app).get("/resource").set("x-client-id", "client-a");
    const response = await request(app).get("/resource").set("x-client-id", "client-a");

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      error: "Too Many Requests"
    });
    expect(response.headers["x-ratelimit-limit"]).toBe("2");
    expect(response.headers["x-ratelimit-remaining"]).toBe("0");
    expect(response.headers["x-ratelimit-reset"]).toBe("61");
  });

  it("returns 400 when x-client-id is missing", async function testMissingClientId(): Promise<void> {
    const app = createTestApp({
      requestsPerWindow: 2,
      windowMs: 60_000
    });

    const response = await request(app).get("/resource");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "Missing required header: x-client-id"
    });
  });
});
