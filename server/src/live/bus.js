// In-process event bus: the API publishes what just happened in a plant, open browser tabs receive it.
import { EventEmitter } from 'node:events';

const bus = new EventEmitter();
bus.setMaxListeners(0);

export const publish = (plantId, type, data = {}) => bus.emit(`plant:${plantId}`, { type, data, at: Date.now() });

export function subscribe(plantId, listener) {
  bus.on(`plant:${plantId}`, listener);
  return () => bus.off(`plant:${plantId}`, listener);
}
