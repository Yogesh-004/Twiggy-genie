export interface Clock {
  now(): Date;
  nowMs(): number;
}

export const systemClock: Clock = {
  now: () => new Date(),
  nowMs: () => Date.now()
};

export class FrozenClock implements Clock {
  private currentMs: number;

  constructor(initial: Date | number | string) {
    if (typeof initial === 'number') {
      this.currentMs = initial;
    } else if (typeof initial === 'string') {
      this.currentMs = new Date(initial).getTime();
    } else {
      this.currentMs = initial.getTime();
    }
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceMs(ms: number): void {
    this.currentMs += ms;
  }

  set(next: Date | number | string): void {
    this.currentMs = typeof next === 'number' ? next : new Date(next).getTime();
  }
}

/**
 * Formats a Date into IST (Asia/Kolkata, UTC+05:30) hour and minute.
 */
export function getIstMinutesSinceMidnight(date: Date): number {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(date.getTime() + istOffsetMs);
  return istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
}
