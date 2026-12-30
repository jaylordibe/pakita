/** Allows something at most `maximum` times in any `windowMilliseconds`. */
export class RepeatLimit {
  private times: number[] = [];

  constructor(
    private readonly maximum: number,
    private readonly windowMilliseconds: number,
  ) {}

  /** Whether it may happen now; counted when it may. */
  isAllowed(now: number): boolean {
    this.times = this.times.filter(
      (time) => now - time < this.windowMilliseconds,
    );
    if (this.times.length >= this.maximum) return false;
    this.times.push(now);
    return true;
  }
}
