import express, { type Express } from "express";
import type { PolicyResolver } from "../../application/policy-resolver.js";
import type { RateLimiter } from "../../domain/rate-limit.js";
import { createRateLimitMiddleware } from "./create-rate-limit-middleware.js";
import { createHttpRouter } from "./routes/create-http-router.js";

export interface RateLimitedAppOptions {
  readonly serviceName: string;
  readonly rateLimiter: RateLimiter;
  readonly policyResolver: PolicyResolver;
}

export function buildRateLimitedApp(options: RateLimitedAppOptions): Express {
  const app: Express = express();
  const middleware = createRateLimitMiddleware({
    rateLimiter: options.rateLimiter,
    policyResolver: options.policyResolver
  });

  app.use(
    createHttpRouter({
      serviceName: options.serviceName,
      rateLimitMiddleware: middleware
    })
  );

  return app;
}
