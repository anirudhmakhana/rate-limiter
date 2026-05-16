export type ClientId = string;

export interface RateLimitPolicy {
  readonly requestsPerWindow: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: number;
}

export interface RateLimiter {
  evaluate(clientId: ClientId, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

export class RateLimiterUnavailableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RateLimiterUnavailableError";
  }
}
