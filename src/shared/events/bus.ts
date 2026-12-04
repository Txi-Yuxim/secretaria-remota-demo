/**
 * Domain events: modules react to each other through these instead of calling each other.
 * Payloads carry ids only, never personal data.
 */
export interface DomainEventMap {
  'appointment.created': { appointmentId: string };
  'appointment.confirmed': { appointmentId: string };
  'appointment.rescheduled': { appointmentId: string; previousStartsAt: string };
  'appointment.cancelled': { appointmentId: string };
  'appointment.completed': { appointmentId: string };
  'appointment.no_show': { appointmentId: string };
}

export type DomainEventType = keyof DomainEventMap;
export type DomainEventHandler<T extends DomainEventType> = (
  payload: DomainEventMap[T],
) => void | Promise<void>;

export interface EventBus {
  subscribe<T extends DomainEventType>(type: T, handler: DomainEventHandler<T>): () => void;
  /** Runs every handler; if any fail, throws one AggregateError after all have run. */
  publish<T extends DomainEventType>(type: T, payload: DomainEventMap[T]): Promise<void>;
}

export function createEventBus(): EventBus {
  const handlers = new Map<DomainEventType, Set<DomainEventHandler<DomainEventType>>>();

  return {
    subscribe(type, handler) {
      const set = handlers.get(type) ?? new Set();
      set.add(handler as DomainEventHandler<DomainEventType>);
      handlers.set(type, set);
      return () => set.delete(handler as DomainEventHandler<DomainEventType>);
    },
    async publish(type, payload) {
      const errors: unknown[] = [];
      for (const handler of handlers.get(type) ?? []) {
        try {
          await handler(payload);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, `${errors.length} handler(s) failed for ${type}`);
      }
    },
  };
}

/** The app-wide bus. Modules subscribe at startup. */
export const eventBus = createEventBus();

/**
 * Collects events published inside a transaction and hands them to `target` only on `flush`,
 * so nothing is announced for work that ends up rolled back. Subscriptions go to `target`.
 */
export function createDeferredBus(target: EventBus): EventBus & { flush(): Promise<void> } {
  const pending: { type: DomainEventType; payload: DomainEventMap[DomainEventType] }[] = [];
  return {
    subscribe: (type, handler) => target.subscribe(type, handler),
    async publish(type, payload) {
      pending.push({ type, payload });
    },
    async flush() {
      const errors: unknown[] = [];
      for (const { type, payload } of pending.splice(0)) {
        try {
          await target.publish(type, payload);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, 'deferred event handlers failed');
    },
  };
}
