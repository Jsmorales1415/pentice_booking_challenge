import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DeliveryEvent, DeliveryEventType } from '@booking-challenge/shared';

const MAX_RECENT_EVENTS = 100;

export class EventBus {
  private readonly emitter = new EventEmitter();
  private readonly recentEvents: DeliveryEvent[] = [];

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  emit(
    type: DeliveryEventType,
    payload: Omit<DeliveryEvent, 'id' | 'type' | 'timestamp'>
  ): DeliveryEvent {
    const event: DeliveryEvent = {
      id: `evt_${crypto.randomUUID()}`,
      type,
      timestamp: new Date().toISOString(),
      ...payload,
    };

    this.recentEvents.unshift(event);
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.length = MAX_RECENT_EVENTS;
    }

    this.emitter.emit('event', event);
    return event;
  }

  subscribe(listener: (event: DeliveryEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => {
      this.emitter.off('event', listener);
    };
  }

  getRecentEvents(): DeliveryEvent[] {
    return [...this.recentEvents];
  }
}
