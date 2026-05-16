import type { Server } from "node:http";
import { FIXED_WINDOW_DEFAULT_POLICY } from "./config/fixed-window-policy.js";
import { FixedWindowRateLimiter } from "./application/fixed-window-rate-limiter.js";
import { StaticPolicyResolver } from "./application/policy-resolver.js";
import { FixedWindowStore } from "./infrastructure/fixed-window-store.js";
import { SystemClock } from "./infrastructure/time/system-clock.js";
import { buildRateLimitedApp } from "./interfaces/http/build-rate-limited-app.js";

const DEFAULT_PORT: number = 3001;
const SERVICE_NAME: string = "fixed-window-rate-limiter";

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
  const store = new FixedWindowStore();
  const clock = new SystemClock();
  const limiter = new FixedWindowRateLimiter(store, clock);
  const policyResolver = new StaticPolicyResolver(FIXED_WINDOW_DEFAULT_POLICY);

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
    console.log(`Fixed-window rate limiter listening on http://localhost:${port}`);
  });

  server.on("error", function onError(error: Error): void {
    console.error("Failed to start fixed-window rate limiter", error);
    process.exitCode = 1;
  });

  return server;
}

startServer();
