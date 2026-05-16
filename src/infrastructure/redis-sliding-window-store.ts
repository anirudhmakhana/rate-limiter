import type { ClientId } from "../domain/rate-limit.js";

export interface RedisSlidingWindowTransaction {
  zadd(key: string, score: number, member: string): RedisSlidingWindowTransaction;
  pexpire(key: string, ttlMs: number): RedisSlidingWindowTransaction;
  exec(): Promise<readonly unknown[] | null>;
}

export interface RedisSlidingWindowClient {
  watch(key: string): Promise<"OK">;
  unwatch(): Promise<"OK">;
  zremrangebyscore(key: string, min: string, max: number): Promise<number>;
  zcard(key: string): Promise<number>;
  zrange(key: string, start: number, end: number, withScores: "WITHSCORES"): Promise<string[]>;
  multi(): RedisSlidingWindowTransaction;
}

export class RedisSlidingWindowStore {
  private readonly redis: RedisSlidingWindowClient;
  private readonly keyPrefix: string;

  public constructor(redis: RedisSlidingWindowClient, keyPrefix: string = "rate_limit") {
    this.redis = redis;
    this.keyPrefix = keyPrefix;
  }

  public async watch(clientId: ClientId): Promise<void> {
    await this.redis.watch(this.toRedisKey(clientId));
  }

  public async unwatch(): Promise<void> {
    await this.redis.unwatch();
  }

  public async removeOlderThan(clientId: ClientId, cutoffTime: number): Promise<number> {
    return this.redis.zremrangebyscore(this.toRedisKey(clientId), "-inf", cutoffTime);
  }

  public async count(clientId: ClientId): Promise<number> {
    return this.redis.zcard(this.toRedisKey(clientId));
  }

  public async getOldestTimestamp(clientId: ClientId): Promise<number | undefined> {
    const oldestEntry: string[] = await this.redis.zrange(
      this.toRedisKey(clientId),
      0,
      0,
      "WITHSCORES"
    );

    if (oldestEntry.length < 2) {
      return undefined;
    }

    const score: number = Number(oldestEntry[1]);

    if (!Number.isFinite(score)) {
      throw new Error(`Invalid Redis sorted-set score: ${oldestEntry[1]}`);
    }

    return score;
  }

  public async appendRequest(
    clientId: ClientId,
    timestamp: number,
    requestMember: string,
    ttlMs: number
  ): Promise<boolean> {
    const transaction: RedisSlidingWindowTransaction = this.redis.multi();
    transaction.zadd(this.toRedisKey(clientId), timestamp, requestMember);
    transaction.pexpire(this.toRedisKey(clientId), ttlMs);

    const result: readonly unknown[] | null = await transaction.exec();

    return result !== null;
  }

  public toRedisKey(clientId: ClientId): string {
    return `${this.keyPrefix}:${clientId}`;
  }
}
