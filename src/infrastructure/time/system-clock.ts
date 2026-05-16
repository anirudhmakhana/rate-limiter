import type { Clock } from "../../application/clock.js";

export class SystemClock implements Clock {
  public now(): number {
    return Date.now();
  }
}
