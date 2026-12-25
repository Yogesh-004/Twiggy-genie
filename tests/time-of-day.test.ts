import { describe, expect, it } from 'vitest';
import {
  getIstMealPeriod,
  getIstMinutesSinceMidnight,
  getMsUntilNextMealBoundary
} from '../src/clock.js';

function istDate(isoWithOffset: string): Date {
  return new Date(isoWithOffset);
}

describe('Shared IST (Asia/Kolkata) time-of-day meal period utility', () => {
  it('classifies every exact boundary minute across all 5 meal periods', () => {
    const cases: Array<{ ist: string; period: string; displayName: string; mealPhrase: string; nextHour: number }> = [
      // Late night (22:00–04:59)
      { ist: '2026-12-25T00:00:00+05:30', period: 'late_night', displayName: 'Late night', mealPhrase: 'late-night food', nextHour: 5 },
      { ist: '2026-12-25T04:59:59+05:30', period: 'late_night', displayName: 'Late night', mealPhrase: 'late-night food', nextHour: 5 },
      // Breakfast (05:00–10:59)
      { ist: '2026-12-25T05:00:00+05:30', period: 'breakfast', displayName: 'Breakfast', mealPhrase: 'breakfast', nextHour: 11 },
      { ist: '2026-12-25T10:59:59+05:30', period: 'breakfast', displayName: 'Breakfast', mealPhrase: 'breakfast', nextHour: 11 },
      // Lunch (11:00–14:59)
      { ist: '2026-12-25T11:00:00+05:30', period: 'lunch', displayName: 'Lunch', mealPhrase: 'lunch', nextHour: 15 },
      { ist: '2026-12-25T14:59:59+05:30', period: 'lunch', displayName: 'Lunch', mealPhrase: 'lunch', nextHour: 15 },
      // Snacks (15:00–17:59)
      { ist: '2026-12-25T15:00:00+05:30', period: 'snacks', displayName: 'Snacks', mealPhrase: 'snacks', nextHour: 18 },
      { ist: '2026-12-25T17:59:59+05:30', period: 'snacks', displayName: 'Snacks', mealPhrase: 'snacks', nextHour: 18 },
      // Dinner (18:00–21:59)
      { ist: '2026-12-25T18:00:00+05:30', period: 'dinner', displayName: 'Dinner', mealPhrase: 'dinner', nextHour: 22 },
      { ist: '2026-12-25T21:59:59+05:30', period: 'dinner', displayName: 'Dinner', mealPhrase: 'dinner', nextHour: 22 },
      // Late night rollover (22:00–23:59)
      { ist: '2026-12-25T22:00:00+05:30', period: 'late_night', displayName: 'Late night', mealPhrase: 'late-night food', nextHour: 5 },
      { ist: '2026-12-25T23:59:59+05:30', period: 'late_night', displayName: 'Late night', mealPhrase: 'late-night food', nextHour: 5 }
    ];

    for (const c of cases) {
      const info = getIstMealPeriod(istDate(c.ist));
      expect(info.period, c.ist).toBe(c.period);
      expect(info.displayName, c.ist).toBe(c.displayName);
      expect(info.mealPhrase, c.ist).toBe(c.mealPhrase);
      expect(info.nextBoundaryHour, c.ist).toBe(c.nextHour);
    }
  });

  it('handles UTC inputs accurately using Asia/Kolkata', () => {
    // 2026-12-25T05:29:59Z === 10:59:59 IST (breakfast)
    expect(getIstMealPeriod(new Date('2026-12-25T05:29:59.000Z')).period).toBe('breakfast');
    // 2026-12-25T05:30:00Z === 11:00:00 IST (lunch)
    expect(getIstMealPeriod(new Date('2026-12-25T05:30:00.000Z')).period).toBe('lunch');
    expect(getIstMinutesSinceMidnight(new Date('2026-12-25T05:30:00.000Z'))).toBe(11 * 60);
    // 2026-12-24T18:30:00Z === 2026-12-25T00:00:00 IST (midnight -> 0 minutes, late_night)
    expect(getIstMinutesSinceMidnight(new Date('2026-12-24T18:30:00.000Z'))).toBe(0);
    expect(getIstMealPeriod(new Date('2026-12-24T18:30:00.000Z')).period).toBe('late_night');
  });

  it('computes exact milliseconds until the next boundary across midnight rollover', () => {
    // 10:59:58 IST -> 2,000ms until 11:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T10:59:58.000+05:30'))).toBe(2000);
    // 23:59:00 IST -> 5 hours 1 minute until 05:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T23:59:00.000+05:30'))).toBe(
      (5 * 3600 + 60) * 1000
    );
    // 04:59:30 IST -> 30,000ms until 05:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T04:59:30.000+05:30'))).toBe(30000);
    // 11:00:00 IST -> 4 hours until 15:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T11:00:00.000+05:30'))).toBe(4 * 3600 * 1000);
    // 15:00:00 IST -> 3 hours until 18:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T15:00:00.000+05:30'))).toBe(3 * 3600 * 1000);
    // 18:00:00 IST -> 4 hours until 22:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T18:00:00.000+05:30'))).toBe(4 * 3600 * 1000);
    // 22:00:00 IST -> 7 hours until 05:00:00 IST
    expect(getMsUntilNextMealBoundary(istDate('2026-12-25T22:00:00.000+05:30'))).toBe(7 * 3600 * 1000);
  });
});
