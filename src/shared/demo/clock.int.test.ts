import { describe, expect, it } from 'vitest';
import { getDb } from '../db/client';
import {
  appNow,
  changeDemoClock,
  DEMO_CLOCK_MAX_OFFSET_MS,
  DEMO_CLOCK_MIN_INTERVAL_MS,
  getDemoClockOffset,
} from './clock';

const real = new Date('2026-12-07T12:00:00Z');
const after = (ms: number) => new Date(real.getTime() + ms);
const demo = { demoMode: true };
const DAY = 24 * 60 * 60_000;

describe('demo clock', () => {
  it('starts at real time and moves business time forward by the chosen step', async () => {
    expect(await appNow(demo, getDb(), real)).toEqual(real);
    const result = await changeDemoClock({ step: '1d' }, demo, real);
    expect(result).toEqual({ ok: true, now: after(DAY), offsetMs: DAY });
    expect(await appNow(demo, getDb(), real)).toEqual(after(DAY));
    // Real time keeps going under the offset.
    expect(await appNow(demo, getDb(), after(60_000))).toEqual(after(DAY + 60_000));
  });

  it('outside the demo, business time is always real time, and the clock cannot be moved', async () => {
    await changeDemoClock({ step: '1d' }, demo, real);
    expect(await appNow({ demoMode: false }, getDb(), real)).toEqual(real);
    await expect(changeDemoClock({ step: '1h' }, { demoMode: false }, real)).rejects.toThrow(
      /DEMO_MODE=true/,
    );
  });

  it('refuses a second change before the minimum interval, for everyone', async () => {
    await changeDemoClock({ step: '1h' }, demo, real);
    const tooSoon = await changeDemoClock({ step: '1h' }, demo, after(2_000));
    expect(tooSoon).toEqual({
      ok: false,
      reason: 'too_soon',
      retryAfterSeconds: (DEMO_CLOCK_MIN_INTERVAL_MS - 2_000) / 1000,
    });
    expect(await getDemoClockOffset()).toBe(60 * 60_000);
    const next = await changeDemoClock({ step: '1h' }, demo, after(DEMO_CLOCK_MIN_INTERVAL_MS));
    expect(next).toMatchObject({ ok: true, offsetMs: 2 * 60 * 60_000 });
  });

  it('two presses at the same moment move the clock once', async () => {
    const results = await Promise.all([
      changeDemoClock({ step: '1d' }, demo, real),
      changeDemoClock({ step: '1d' }, demo, real),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await getDemoClockOffset()).toBe(DAY);
  });

  it('never runs more than the maximum ahead, and goes back to real time', async () => {
    let t = real;
    const steps = DEMO_CLOCK_MAX_OFFSET_MS / DAY;
    for (let i = 0; i < steps; i++) {
      t = new Date(t.getTime() + DEMO_CLOCK_MIN_INTERVAL_MS);
      expect((await changeDemoClock({ step: '1d' }, demo, t)).ok).toBe(true);
    }
    t = new Date(t.getTime() + DEMO_CLOCK_MIN_INTERVAL_MS);
    expect(await changeDemoClock({ step: '1h' }, demo, t)).toEqual({
      ok: false,
      reason: 'max_offset',
    });
    t = new Date(t.getTime() + DEMO_CLOCK_MIN_INTERVAL_MS);
    expect(await changeDemoClock({ reset: true }, demo, t)).toEqual({
      ok: true,
      now: t,
      offsetMs: 0,
    });
  });
});
