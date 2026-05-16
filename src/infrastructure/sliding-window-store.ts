import type { ClientId } from "../domain/rate-limit.js";

export class SlidingWindowStore {
  private readonly requestLogs: Map<ClientId, number[]>;

  public constructor(initialRequestLogs?: Map<ClientId, number[]>) {
    this.requestLogs = initialRequestLogs ?? new Map<ClientId, number[]>();
  }

  public get(clientId: ClientId): number[] | undefined {
    return this.requestLogs.get(clientId);
  }

  public set(clientId: ClientId, requestTimestamps: number[]): void {
    this.requestLogs.set(clientId, requestTimestamps);
  }
}
