import type { Clock } from "../../src/application/clock.js";

export class FakeClock implements Clock {
  private currentTime: number;

  public constructor(initialTime: number) {
    this.currentTime = initialTime;
  }

  public now(): number {
    return this.currentTime;
  }

  public advanceBy(milliseconds: number): void {
    this.currentTime += milliseconds;
  }
}
