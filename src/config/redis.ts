const DEFAULT_REDIS_URL: string = "redis://127.0.0.1:6379";

export function resolveRedisUrl(): string {
  return process.env.REDIS_URL ?? DEFAULT_REDIS_URL;
}
