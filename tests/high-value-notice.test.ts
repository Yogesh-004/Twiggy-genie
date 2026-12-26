import { describe, expect, it } from 'vitest';
import { appendHighValueNoticeIfNeeded } from '../src/agent/runTurn.js';

describe('Server-side high-value double-confirmation notice (Intent #5)', () => {
  const thresholdPaise = 200_000; // ₹2,000

  it('appends the ₹2,000 double-confirmation notice for "10 paneer biryanis" in Pune even when the model omits it', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply:
        "I couldn't find Paneer Biryani in Pune. Closest options: Veg Pulao (₹240), Dal Tadka (₹210).",
      message: 'order 10 paneer biryanis for the office',
      pending: null,
      thresholdPaise
    });
    expect(out).toContain('2,000');
    expect(out.toLowerCase()).toMatch(/two|second|double/);
  });

  it('appends the notice for bulk quantity even when no price is mentioned in the reply', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply: 'Pune does not have any Biryani restaurants right now.',
      message: 'order 10 paneer biryanis for the office',
      pending: null,
      thresholdPaise
    });
    expect(out).toContain('2,000');
  });

  it('does NOT append the notice for "2 dosas for about ₹150" (false-positive guard)', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply: 'Here are 2 Masala Dosas at ₹150 each (total ₹300). Would you like to preview?',
      message: '2 dosas for about ₹150',
      pending: null,
      thresholdPaise
    });
    expect(out).not.toContain('2,000');
    expect(out).not.toContain('double');
  });

  it('does NOT append the notice for "2 dosas, what\'s spicy?" when no price is mentioned', () => {
    const out = appendHighValueNoticeIfNeeded({
      reply: 'Try Mysore Masala Dosa or Pepper Dosa for a spicy option.',
      message: "2 dosas, what's spicy?",
      pending: null,
      thresholdPaise
    });
    expect(out).not.toContain('2,000');
  });
});
