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

const IST_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

export type MealPeriod = 'breakfast' | 'lunch' | 'snacks' | 'dinner' | 'late_night';

export interface MealPeriodInfo {
  period: MealPeriod;
  /** Short display label for the current meal period. */
  displayName: string;
  /** Natural phrase used inside "Order <mealPhrase> by conversation. Safely." */
  mealPhrase: string;
  /** Next IST hour (0-23) where this period transitions to the next one. */
  nextBoundaryHour: number;
}

export function getIstTimeParts(date: Date): { hour: number; minute: number; second: number } {
  const parts = IST_FORMATTER.formatToParts(date);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const rawHour = read('hour');
  return {
    // Some engines format midnight as 24 even with h23; normalize to 0.
    hour: rawHour === 24 ? 0 : rawHour,
    minute: read('minute'),
    second: read('second')
  };
}

/**
 * Formats a Date into IST (Asia/Kolkata) minutes since midnight (0..1439).
 */
export function getIstMinutesSinceMidnight(date: Date): number {
  const { hour, minute } = getIstTimeParts(date);
  return hour * 60 + minute;
}

/**
 * Classifies a Date into the current IST (Asia/Kolkata) meal period:
 * - Breakfast:  05:00–10:59
 * - Lunch:      11:00–14:59
 * - Snacks:     15:00–17:59
 * - Dinner:     18:00–21:59
 * - Late night: 22:00–04:59
 */
export function getIstMealPeriod(date: Date = new Date()): MealPeriodInfo {
  const { hour } = getIstTimeParts(date);

  if (hour >= 5 && hour < 11) {
    return { period: 'breakfast', displayName: 'Breakfast', mealPhrase: 'breakfast', nextBoundaryHour: 11 };
  }
  if (hour >= 11 && hour < 15) {
    return { period: 'lunch', displayName: 'Lunch', mealPhrase: 'lunch', nextBoundaryHour: 15 };
  }
  if (hour >= 15 && hour < 18) {
    return { period: 'snacks', displayName: 'Snacks', mealPhrase: 'snacks', nextBoundaryHour: 18 };
  }
  if (hour >= 18 && hour < 22) {
    return { period: 'dinner', displayName: 'Dinner', mealPhrase: 'dinner', nextBoundaryHour: 22 };
  }
  return {
    period: 'late_night',
    displayName: 'Late night',
    mealPhrase: 'late-night food',
    nextBoundaryHour: 5
  };
}

/**
 * Returns milliseconds until the next IST meal-period boundary (minimum 1000ms).
 */
export function getMsUntilNextMealBoundary(date: Date = new Date()): number {
  const { hour, minute, second } = getIstTimeParts(date);
  const { nextBoundaryHour } = getIstMealPeriod(date);
  const currentSec = hour * 3600 + minute * 60 + second;
  const targetSec = nextBoundaryHour * 3600;
  const deltaSec = targetSec > currentSec ? targetSec - currentSec : 24 * 3600 - currentSec + targetSec;
  const deltaMs = deltaSec * 1000 - date.getUTCMilliseconds();
  return Math.max(1000, deltaMs);
}
