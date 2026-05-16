import type { Server } from "node:http";
import { Redis } from "ioredis";
import { StaticPolicyResolver } from "./application/policy-resolver.js";
import { RedisSlidingWindowRateLimiter } from "./application/redis-sliding-window-rate-limiter.js";
import { resolveRedisUrl } from "./config/redis.js";
import { REDIS_SLIDING_WINDOW_DEFAULT_POLICY } from "./config/redis-sliding-window-policy.js";
import { RedisSlidingWindowStore } from "./infrastructure/redis-sliding-window-store.js";
import { SystemClock } from "./infrastructure/time/system-clock.js";
import { buildRateLimitedApp } from "./interfaces/http/build-rate-limited-app.js";

const DEFAULT_PORT: number = 3001;
const SERVICE_NAME: string = "redis-sliding-window-rate-limiter";

function resolvePort(): number {
  const rawPort: string | undefined = process.env.PORT;

  if (rawPort === undefined) {
    return DEFAULT_PORT;
  }

  const parsedPort: number = Number(rawPort);

  if (!Number.isInteger(parsedPort) || parsedPort <= 0) {
    throw new Error(`Invalid PORT value: ${rawPort}`);
  }

  return parsedPort;
}

function createApp() {
  const redis = new Redis(resolveRedisUrl());
  redis.on("error", function onRedisError(error: Error): void {
    console.error("Redis client error", error);
  });

  const store = new RedisSlidingWindowStore(redis);
  const clock = new SystemClock();
  const limiter = new RedisSlidingWindowRateLimiter(store, clock);
  const policyResolver = new StaticPolicyResolver(REDIS_SLIDING_WINDOW_DEFAULT_POLICY);

  return buildRateLimitedApp({
    serviceName: SERVICE_NAME,
    rateLimiter: limiter,
    policyResolver
  });
}

function startServer(): Server {
  const app = createApp();
  const port: number = resolvePort();

  const server: Server = app.listen(port, function onListen(): void {
    console.log(`Redis sliding-window rate limiter listening on http://localhost:${port}`);
  });

  server.on("error", function onError(error: Error): void {
    console.error("Failed to start Redis sliding-window rate limiter", error);
    process.exitCode = 1;
  });

  return server;
}

startServer();
