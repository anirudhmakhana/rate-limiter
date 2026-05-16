import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { PolicyResolver } from "../../application/policy-resolver.js";
import {
  RateLimiterUnavailableError,
  type RateLimitDecision,
  type RateLimiter
} from "../../domain/rate-limit.js";

export interface RateLimitMiddlewareOptions {
  readonly rateLimiter: RateLimiter;
  readonly policyResolver: PolicyResolver;
  readonly clientIdHeaderName?: string;
}

const DEFAULT_CLIENT_ID_HEADER_NAME: string = "x-client-id";

function resolveClientId(request: Request, headerName: string): string | null {
  const rawHeaderValue: string | undefined = request.header(headerName);

  if (rawHeaderValue === undefined) {
    return null;
  }

  const clientId: string = rawHeaderValue.trim();

  if (clientId.length === 0) {
    return null;
  }

  return clientId;
}

function applyRateLimitHeaders(response: Response, decision: RateLimitDecision): void {
  response.setHeader("X-RateLimit-Limit", String(decision.limit));
  response.setHeader("X-RateLimit-Remaining", String(decision.remaining));
  response.setHeader("X-RateLimit-Reset", String(Math.ceil(decision.resetAt / 1000)));
}

export function createRateLimitMiddleware(options: RateLimitMiddlewareOptions): RequestHandler {
  const clientIdHeaderName: string = options.clientIdHeaderName ?? DEFAULT_CLIENT_ID_HEADER_NAME;

  return async function rateLimitMiddleware(
    request: Request,
    response: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const clientId: string | null = resolveClientId(request, clientIdHeaderName);

      if (clientId === null) {
        response.status(400).json({
          error: `Missing required header: ${clientIdHeaderName}`
        });
        return;
      }

      const policy = await options.policyResolver.resolve(clientId);
      const decision = await options.rateLimiter.evaluate(clientId, policy);

      applyRateLimitHeaders(response, decision);

      if (!decision.allowed) {
        response.status(429).json({
          error: "Too Many Requests"
        });
        return;
      }

      next();
    } catch (error: unknown) {
      if (error instanceof RateLimiterUnavailableError) {
        response.status(503).json({
          error: "Rate Limiter Unavailable"
        });
        return;
      }

      next(error);
    }
  };
}
