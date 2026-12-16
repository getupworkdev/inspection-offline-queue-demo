import { describe, expect, test } from 'vitest';

import { FakeServer } from '../src/core/fake-server';
import { backoff, SyncEngine } from '../src/core/queue';
import { createRegistry } from '../src/core/types-catalog';
import { MemoryStore } from '../src/core/types';

function setup() {
  let now = 1_000;
  let n = 0;
  const clock = { advance: (ms: number) => (now += ms) };
  const store = new MemoryStore();
  const server = new FakeServer(() => now);
  const make = () => new SyncEngine(store, server, createRegistry(), () => now, () => `item-${++n}`);
  return { store, server, engine: make(), restart: make, clock };
}

const photo = (i: number) => ({ type: 'photo', payload: { unitId: 'unit-1', takenAt: i }, file: new Uint8Array(2048).fill(i % 251) });

describe('nothing is lost', () => {
  test('150 photos taken offline survive an app kill and all upload afterwards', async () => {
    const t = setup();
    t.server.offline = true;
    for (let i = 1; i <= 150; i++) await t.engine.enqueue(photo(i));
    await t.engine.drain();
    expect((await t.store.all()).length).toBe(150);

    const afterRestart = t.restart(); // a new engine on the same storage = force-quit and reopen
    t.server.offline = false;
    await afterRestart.retryNow();
    const report = await afterRestart.drain();

    expect(report.confirmed).toHaveLength(150);
    expect(await afterRestart.counts()).toEqual({ waiting: 0, conflicts: 0 });
    expect(t.server.state.files).toHaveLength(150);
  });

  test('server fingerprints match the device for every file', async () => {
    const t = setup();
    const items = [];
    for (let i = 1; i <= 20; i++) items.push(await t.engine.enqueue(photo(i)));
    await t.engine.drain();
    const onServer = new Set(t.server.state.files.map((f) => f.fingerprint));
    expect(items.every((i) => onServer.has(i.fingerprint))).toBe(true);
  });
});

describe('nothing is duplicated', () => {
  test('server dies after storing but before answering: the resend stores nothing twice', async () => {
    const t = setup();
    for (let i = 1; i <= 5; i++) await t.engine.enqueue(photo(i));
    t.server.dropResponses = 1;

    const first = await t.engine.drain();
    expect(first.confirmed).toHaveLength(0);
    expect(first.stoppedBy).toMatch(/Connection lost/);
    expect((await t.store.all()).length).toBe(5); // still queued: no confirmation was seen

    t.clock.advance(60_000);
    const second = await t.engine.drain();
    expect(second.confirmed).toHaveLength(5);
    expect(t.server.state.files).toHaveLength(5);
    expect(t.server.state.duplicatesPrevented).toBe(1);
  });

  test('server down: items wait in order and resume on their own once it is back', async () => {
    const t = setup();
    for (let i = 1; i <= 3; i++) await t.engine.enqueue(photo(i));
    t.server.down = true;
    await t.engine.drain();
    expect(t.server.state.files).toHaveLength(0);
    expect((await t.store.all())[0]).toMatchObject({ attempts: 1, lastError: 'Server unavailable' });

    t.server.down = false;
    t.clock.advance(backoff(1));
    expect((await t.engine.drain()).confirmed).toEqual(['item-1', 'item-2', 'item-3']);
  });
});

describe('an item leaves the queue only on a matching fingerprint', () => {
  test('a damaged upload stays queued and is replaced by the good one', async () => {
    const t = setup();
    const item = await t.engine.enqueue(photo(7));
    t.server.corruptUploads = 1;

    const first = await t.engine.drain();
    expect(first.confirmed).toHaveLength(0);
    expect((await t.store.all())[0].lastError).toMatch(/does not match/);

    t.clock.advance(backoff(1));
    await t.engine.drain();
    expect(await t.engine.counts()).toEqual({ waiting: 0, conflicts: 0 });
    expect(t.server.state.files).toHaveLength(1);
    expect(t.server.state.files[0].fingerprint).toBe(item.fingerprint);
  });

  test('retries back off and are capped', () => {
    expect([1, 2, 3, 4].map(backoff)).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(backoff(30)).toBe(300_000);
  });
});

describe('conflicts are kept and shown', () => {
  const edit = (condition: string, baseVersion: number) => ({ type: 'unit-condition', payload: { recordId: 'unit-1', condition }, baseVersion });

  test('two devices edit the same unit: the second is held with both copies', async () => {
    const t = setup();
    t.server.editFromAnotherDevice('unit-1', { recordId: 'unit-1', condition: 'Needs paint' });
    const mine = await t.engine.enqueue(edit('Water damage', 0));

    const report = await t.engine.drain();
    expect(report.conflicts).toEqual([mine.id]);
    const held = (await t.store.all())[0];
    expect(held.status).toBe('conflict');
    expect(held.payload).toMatchObject({ condition: 'Water damage' });
    expect(held.serverCopy).toMatchObject({ version: 1, value: { condition: 'Needs paint' } });
    expect(t.server.state.records['unit-1'].value).toMatchObject({ condition: 'Needs paint' }); // not overwritten
  });

  test('keeping mine resends on top of the server version; keeping theirs drops the local edit', async () => {
    const t = setup();
    t.server.editFromAnotherDevice('unit-1', { condition: 'Needs paint' });
    const a = await t.engine.enqueue(edit('Water damage', 0));
    await t.engine.drain();
    await t.engine.resolveConflict(a.id, 'mine');
    await t.engine.drain();
    expect(t.server.state.records['unit-1']).toMatchObject({ version: 2, value: { condition: 'Water damage' } });

    t.server.editFromAnotherDevice('unit-1', { condition: 'Repaired' });
    const b = await t.engine.enqueue(edit('Still wet', 2));
    await t.engine.drain();
    await t.engine.resolveConflict(b.id, 'theirs');
    expect(await t.engine.counts()).toEqual({ waiting: 0, conflicts: 0 });
    expect(t.server.state.records['unit-1'].value).toMatchObject({ condition: 'Repaired' });
  });
});

describe('extension point', () => {
  test('a new data type syncs after one registry entry, with no change to the engine', async () => {
    const t = setup();
    const registry = createRegistry();
    registry.define({
      name: 'meter-reading',
      validate(p) {
        const v = p as { unitId: string; kwh: number };
        if (typeof v.kwh !== 'number') throw new Error('kwh must be a number');
        return v;
      },
    });
    const engine = new SyncEngine(t.store, t.server, registry, () => 1_000, () => 'm-1');
    t.server.offline = true;
    await engine.enqueue({ type: 'meter-reading', payload: { unitId: 'unit-9', kwh: 4821 } });
    t.server.offline = false;
    expect((await engine.drain()).confirmed).toEqual(['m-1']);
    expect(t.server.state.files[0]).toMatchObject({ type: 'meter-reading', payload: { kwh: 4821 } });
  });

  test('invalid data is refused before it reaches the queue', async () => {
    const t = setup();
    await expect(t.engine.enqueue({ type: 'photo-note', payload: { unitId: 'u', photoId: 'p', text: '  ' } })).rejects.toThrow(/some text/);
    await expect(t.engine.enqueue({ type: 'nope', payload: {} })).rejects.toThrow(/Unknown data type/);
    expect(await t.store.all()).toHaveLength(0);
  });
});
