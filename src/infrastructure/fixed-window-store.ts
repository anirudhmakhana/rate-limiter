import type { ClientId } from "../domain/rate-limit.js";

export interface FixedWindowRecord {
  readonly count: number;
  readonly windowStart: number;
}

export class FixedWindowStore {
  private readonly records: Map<ClientId, FixedWindowRecord>;

  public constructor(initialRecords?: Map<ClientId, FixedWindowRecord>) {
    this.records = initialRecords ?? new Map<ClientId, FixedWindowRecord>();
  }

  public get(clientId: ClientId): FixedWindowRecord | undefined {
    return this.records.get(clientId);
  }

  public set(clientId: ClientId, record: FixedWindowRecord): void {
    this.records.set(clientId, record);
  }
}
