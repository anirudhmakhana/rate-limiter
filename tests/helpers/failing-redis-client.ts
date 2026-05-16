import type {
  RedisSlidingWindowClient,
  RedisSlidingWindowTransaction
} from "../../src/infrastructure/redis-sliding-window-store.js";

export class FailingRedisClient implements RedisSlidingWindowClient {
  private readonly error: Error;

  public constructor(error: Error) {
    this.error = error;
  }

  public async watch(_key: string): Promise<"OK"> {
    throw this.error;
  }

  public async unwatch(): Promise<"OK"> {
    throw this.error;
  }

  public async zremrangebyscore(_key: string, _min: string, _max: number): Promise<number> {
    throw this.error;
  }

  public async zcard(_key: string): Promise<number> {
    throw this.error;
  }

  public async zrange(
    _key: string,
    _start: number,
    _end: number,
    _withScores: "WITHSCORES"
  ): Promise<string[]> {
    throw this.error;
  }

  public multi(): RedisSlidingWindowTransaction {
    throw this.error;
  }
}
