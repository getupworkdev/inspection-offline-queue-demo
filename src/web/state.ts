import { FakeServer, type ServerState } from '../core/fake-server';
import { SyncEngine } from '../core/queue';
import { createRegistry } from '../core/types-catalog';
import { IdbQueueStore } from './idb';

const read = <T,>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
};
export const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
export const load = read;

export const store = new IdbQueueStore();
export const server = new FakeServer(Date.now, (s) => save('server', s));
server.state = read<ServerState>('server', server.state);
server.offline = read('offline', false);
server.down = read('down', false);

export const engine = new SyncEngine(store, server, createRegistry());

export const UNITS = Array.from({ length: 50 }, (_, i) => {
  const floor = Math.floor(i / 10) + 1;
  return { id: `unit-${floor}${String((i % 10) + 1).padStart(2, '0')}`, label: `Unit ${floor}${String((i % 10) + 1).padStart(2, '0')}`, floor };
});
