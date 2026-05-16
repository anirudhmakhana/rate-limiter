import type {
  RedisSlidingWindowClient,
  RedisSlidingWindowTransaction
} from "../../src/infrastructure/redis-sliding-window-store.js";

interface SortedSetEntry {
  readonly member: string;
  readonly score: number;
}

export class FakeRedisClient implements RedisSlidingWindowClient {
  private readonly entries: Map<string, SortedSetEntry[]>;
  private readonly versions: Map<string, number>;
  private watchedKey: string | null;
  private watchedVersion: number | null;
  private abortNextExec: boolean;
  private commandFailure: Error | null;

  public constructor() {
    this.entries = new Map<string, SortedSetEntry[]>();
    this.versions = new Map<string, number>();
    this.watchedKey = null;
    this.watchedVersion = null;
    this.abortNextExec = false;
    this.commandFailure = null;
  }

  public async watch(key: string): Promise<"OK"> {
    this.throwIfConfigured();
    this.watchedKey = key;
    this.watchedVersion = this.getVersion(key);
    return "OK";
  }

  public async unwatch(): Promise<"OK"> {
    this.throwIfConfigured();
    this.watchedKey = null;
    this.watchedVersion = null;
    return "OK";
  }

  public async zremrangebyscore(key: string, min: string, max: number): Promise<number> {
    this.throwIfConfigured();
    const lowerBound: number = min === "-inf" ? Number.NEGATIVE_INFINITY : Number(min);
    const currentEntries: SortedSetEntry[] = this.getEntriesForKey(key);
    const remainingEntries: SortedSetEntry[] = currentEntries.filter(function keepEntry(
      entry: SortedSetEntry
    ): boolean {
      return !(entry.score >= lowerBound && entry.score <= max);
    });
    const removedCount: number = currentEntries.length - remainingEntries.length;

    if (removedCount > 0) {
      this.entries.set(key, remainingEntries);
      this.bumpVersion(key);
    }

    return removedCount;
  }

  public async zcard(key: string): Promise<number> {
    this.throwIfConfigured();
    return this.getEntriesForKey(key).length;
  }

  public async zrange(
    key: string,
    start: number,
    end: number,
    withScores: "WITHSCORES"
  ): Promise<string[]> {
    this.throwIfConfigured();

    if (withScores !== "WITHSCORES") {
      throw new Error(`Unsupported zrange mode: ${withScores}`);
    }

    const sortedEntries: SortedSetEntry[] = [...this.getEntriesForKey(key)].sort(function sortEntries(
      left: SortedSetEntry,
      right: SortedSetEntry
    ): number {
      if (left.score === right.score) {
        return left.member.localeCompare(right.member);
      }

      return left.score - right.score;
    });
    const normalizedEnd: number = end >= 0 ? end + 1 : sortedEntries.length;
    const rangeEntries: SortedSetEntry[] = sortedEntries.slice(start, normalizedEnd);

    if (rangeEntries.length === 0) {
      return [];
    }

    const firstEntry: SortedSetEntry = rangeEntries[0] as SortedSetEntry;

    return [firstEntry.member, String(firstEntry.score)];
  }

  public multi(): RedisSlidingWindowTransaction {
    this.throwIfConfigured();
    return new FakeRedisTransaction(this);
  }

  public scheduleExecAbort(): void {
    this.abortNextExec = true;
  }

  public setCommandFailure(error: Error): void {
    this.commandFailure = error;
  }

  public getMembers(key: string): string[] {
    return this.getEntriesForKey(key).map(function toMember(entry: SortedSetEntry): string {
      return entry.member;
    });
  }

  public getScores(key: string): number[] {
    return this.getEntriesForKey(key).map(function toScore(entry: SortedSetEntry): number {
      return entry.score;
    });
  }

  public commitTransaction(operations: readonly FakeTransactionOperation[]): boolean {
    const watchedKey: string | null = this.watchedKey;
    const watchedVersion: number | null = this.watchedVersion;
    const shouldAbortBecauseOfConflict: boolean =
      this.abortNextExec ||
      (watchedKey !== null &&
        watchedVersion !== null &&
        this.getVersion(watchedKey) !== watchedVersion);

    this.abortNextExec = false;
    this.watchedKey = null;
    this.watchedVersion = null;

    if (shouldAbortBecauseOfConflict) {
      return false;
    }

    for (const operation of operations) {
      if (operation.type === "zadd") {
        this.applyZadd(operation.key, operation.score, operation.member);
        continue;
      }

      if (operation.type === "pexpire") {
        this.bumpVersion(operation.key);
      }
    }

    return true;
  }

  private throwIfConfigured(): void {
    if (this.commandFailure !== null) {
      throw this.commandFailure;
    }
  }

  private applyZadd(key: string, score: number, member: string): void {
    const currentEntries: SortedSetEntry[] = this.getEntriesForKey(key);
    const withoutExistingMember: SortedSetEntry[] = currentEntries.filter(function keepEntry(
      entry: SortedSetEntry
    ): boolean {
      return entry.member !== member;
    });

    withoutExistingMember.push({
      member,
      score
    });

    this.entries.set(key, withoutExistingMember);
    this.bumpVersion(key);
  }

  private getEntriesForKey(key: string): SortedSetEntry[] {
    return this.entries.get(key) ?? [];
  }

  private getVersion(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  private bumpVersion(key: string): void {
    this.versions.set(key, this.getVersion(key) + 1);
  }
}

type FakeTransactionOperation =
  | {
      readonly type: "zadd";
      readonly key: string;
      readonly score: number;
      readonly member: string;
    }
  | {
      readonly type: "pexpire";
      readonly key: string;
      readonly ttlMs: number;
    };

class FakeRedisTransaction implements RedisSlidingWindowTransaction {
  private readonly client: FakeRedisClient;
  private readonly operations: FakeTransactionOperation[];

  public constructor(client: FakeRedisClient) {
    this.client = client;
    this.operations = [];
  }

  public zadd(key: string, score: number, member: string): RedisSlidingWindowTransaction {
    this.operations.push({
      type: "zadd",
      key,
      score,
      member
    });

    return this;
  }

  public pexpire(key: string, ttlMs: number): RedisSlidingWindowTransaction {
    this.operations.push({
      type: "pexpire",
      key,
      ttlMs
    });

    return this;
  }

  public async exec(): Promise<readonly unknown[] | null> {
    const committed: boolean = this.client.commitTransaction(this.operations);

    if (!committed) {
      return null;
    }

    return this.operations.map(function toRedisResult(): readonly [null, string] {
      return [null, "OK"];
    });
  }
}
