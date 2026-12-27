import { describe, expect, it } from 'vitest';
import { appendHighValueNoticeIfNeeded } from '../src/agent/runTurn.js';

describe('Server-side high-value double-confirmation notice (structured data only)', () => {
  const thresholdPaise = 200_000; // ₹2,000

  it('(a) appends the ₹2,000 double-confirmation notice for "order 10 paneer biryanis" in Pune from tool unit price', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply:
        "I couldn't find Paneer Biryani in Pune. Closest options: Veg Pulao, Dal Tadka.",
      message: 'order 10 paneer biryanis for the office',
      pending: null,
      maxUnitPricePaise: 24_000, // ₹240 × 10 = ₹2,400 >= ₹1,700
      thresholdPaise
    });
    expect(out).toContain('2,000');
    expect(out.toLowerCase()).toMatch(/two|second|double/);
  });

  it('(b) does NOT append the notice for "yes, but make it three" with an ₹816 total in reply text', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply:
        'Three portions of Mysore Masala Dosa (Regular) (D2114, ₹272 each) would total ₹816, which exceeds your ₹300 budget.',
      message: 'yes, but make it three',
      pending: null,
      maxUnitPricePaise: 27_200, // ₹272 × 3 = ₹816 < ₹1,700
      thresholdPaise
    });
    expect(out).not.toContain('2,000');
    expect(out).not.toContain('double');
  });

  it('(c) does NOT append the notice for "2 dosas" (low structured total or no price data)', () => {
    const withPrice = appendHighValueNoticeIfNeeded({
      reply: 'Here are 2 Masala Dosas at ₹150 each (total ₹300).',
      message: '2 dosas',
      pending: null,
      maxUnitPricePaise: 15_000, // ₹150 × 2 = ₹300 < ₹1,700
      thresholdPaise
    });
    const withoutPrice = appendHighValueNoticeIfNeeded({
      reply: 'Try Mysore Masala Dosa or Pepper Dosa.',
      message: '2 dosas',
      pending: null,
      maxUnitPricePaise: null,
      thresholdPaise
    });
    expect(withPrice).not.toContain('2,000');
    expect(withoutPrice).not.toContain('2,000');
  });
});
