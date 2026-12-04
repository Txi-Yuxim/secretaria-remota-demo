import { describe, expect, it, vi } from 'vitest';
import { createDeferredBus, createEventBus } from './bus';

describe('event bus', () => {
  it('delivers payloads to every subscriber of the type, and only to them', async () => {
    const bus = createEventBus();
    const cancelled = vi.fn();
    const completed = vi.fn();
    bus.subscribe('appointment.cancelled', cancelled);
    bus.subscribe('appointment.completed', completed);

    await bus.publish('appointment.cancelled', { appointmentId: 'a1' });

    expect(cancelled).toHaveBeenCalledWith({ appointmentId: 'a1' });
    expect(completed).not.toHaveBeenCalled();
  });

  it('runs all handlers even when one fails, then reports the failure', async () => {
    const bus = createEventBus();
    const after = vi.fn();
    bus.subscribe('appointment.created', () => {
      throw new Error('boom');
    });
    bus.subscribe('appointment.created', after);

    await expect(
      bus.publish('appointment.created', { appointmentId: 'a1' }),
    ).rejects.toBeInstanceOf(AggregateError);
    expect(after).toHaveBeenCalledOnce();
  });

  it('stops delivering after unsubscribe', async () => {
    const bus = createEventBus();
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('appointment.confirmed', handler);
    unsubscribe();
    await bus.publish('appointment.confirmed', { appointmentId: 'a1' });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('deferred bus', () => {
  it('holds events until flush, then delivers them in order', async () => {
    const target = createEventBus();
    const seen: string[] = [];
    target.subscribe('appointment.created', (p) => {
      seen.push(`created ${p.appointmentId}`);
    });
    target.subscribe('appointment.cancelled', (p) => {
      seen.push(`cancelled ${p.appointmentId}`);
    });
    const deferred = createDeferredBus(target);

    await deferred.publish('appointment.created', { appointmentId: 'a1' });
    await deferred.publish('appointment.cancelled', { appointmentId: 'a1' });
    expect(seen).toEqual([]);

    await deferred.flush();
    expect(seen).toEqual(['created a1', 'cancelled a1']);
    await deferred.flush();
    expect(seen).toHaveLength(2);
  });

  it('drops nothing on the floor when it is never flushed (rolled-back work)', async () => {
    const target = createEventBus();
    const handler = vi.fn();
    target.subscribe('appointment.created', handler);
    const deferred = createDeferredBus(target);
    await deferred.publish('appointment.created', { appointmentId: 'a1' });
    expect(handler).not.toHaveBeenCalled();
  });
});
