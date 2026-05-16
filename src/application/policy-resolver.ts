import type { ClientId, RateLimitPolicy } from "../domain/rate-limit.js";

export interface PolicyResolver {
  resolve(clientId: ClientId): Promise<RateLimitPolicy>;
}

export class StaticPolicyResolver implements PolicyResolver {
  private readonly policy: RateLimitPolicy;

  public constructor(policy: RateLimitPolicy) {
    this.policy = policy;
  }

  public async resolve(_clientId: ClientId): Promise<RateLimitPolicy> {
    return this.policy;
  }
}
