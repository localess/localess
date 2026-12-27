/** Thrown by {@link WorkLimiter.run} when every slot is taken and the queue is full: refused without doing the work. */
export class WorkLimiterFullError extends Error {
  constructor() {
    super('Every slot is busy and the queue is full');
  }
}

/**
 * Runs at most `slots` jobs at once. Up to `queue` more wait for a slot, first come first served; any beyond that are
 * refused at once with {@link WorkLimiterFullError}, so a flood costs the refusal and nothing more.
 */
export class WorkLimiter {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly slots: number,
    private readonly queue: number,
  ) {}

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running < this.slots) {
      this.running++;
    } else if (this.waiting.length < this.queue) {
      // Resolved by a finishing job, which hands its slot over: `running` stays as it is.
      await new Promise<void>(resolve => this.waiting.push(resolve));
    } else {
      throw new WorkLimiterFullError();
    }
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
