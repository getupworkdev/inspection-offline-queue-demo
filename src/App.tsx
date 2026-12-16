import { useCallback, useEffect, useRef, useState } from 'react';

import { measureRoom, rectangle, feet, type RoomMeasurements, type RoomScan } from './core/room';
import type { QueueItem } from './core/types';
import { photos as photoStore, resetEverything, type LocalPhoto } from './web/idb';
import { compress, testPhoto } from './web/photo';
import { engine, load, save, server, store, UNITS } from './web/state';

type Tab = 'walk' | 'queue' | 'rooms' | 'server';

const SAMPLE_ROOMS: RoomScan[] = [
  rectangle('Bedroom', 12, 10, 8, [{ kind: 'door', width: feet(3), height: feet(6.75) }, { kind: 'window', width: feet(4), height: feet(3) }]),
  rectangle('Kitchen', 14, 9, 8, [{ kind: 'opening', width: feet(5), height: feet(7) }, { kind: 'window', width: feet(3), height: feet(3) }]),
  rectangle('Bathroom', 8, 5, 8, [{ kind: 'door', width: feet(2.5), height: feet(6.75) }]),
];

const short = (fp: string) => `${fp.slice(0, 8)}…${fp.slice(-4)}`;
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

export default function App() {
  const [tab, setTab] = useState<Tab>('walk');
  const [downloaded, setDownloaded] = useState(() => load('property', false));
  const [unitId, setUnitId] = useState(() => load('unit', UNITS[0].id));
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [localPhotos, setLocalPhotos] = useState<LocalPhoto[]>([]);
  const [, bump] = useState(0);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [condition, setCondition] = useState('');
  const [rooms, setRooms] = useState<Record<string, RoomMeasurements>>(() => load('rooms', {}));
  const versions = useRef<Record<string, number>>(load('versions', {}));
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setQueue(await store.all());
    setLocalPhotos(await photoStore.all());
    bump((n) => n + 1);
  }, []);

  // The sync loop: try to drain every 1.5 s. Offline or server down simply leaves items waiting.
  useEffect(() => {
    refresh();
    const timer = setInterval(async () => {
      // With no connection there is nothing to try; the phone tells the app when it is back.
      if (server.offline) return refresh();
      const before = await store.all();
      const report = await engine.drain();
      for (const id of report.confirmed) {
        const item = before.find((i) => i.id === id);
        const recordId = (item?.payload as { recordId?: string })?.recordId;
        if (item?.type === 'unit-condition' && recordId) versions.current[recordId] = server.state.records[recordId]?.version ?? 0;
      }
      save('versions', versions.current);
      refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [refresh]);

  const unit = UNITS.find((u) => u.id === unitId) ?? UNITS[0];
  const waiting = queue.filter((i) => i.status === 'waiting');
  const conflicts = queue.filter((i) => i.status === 'conflict');
  const waitingKeys = new Set(queue.map((i) => i.fingerprint));
  const serverPrints = new Set(server.state.files.map((f) => f.fingerprint));
  const uploaded = localPhotos.filter((p) => !waitingKeys.has(p.fingerprint));
  const allMatch = uploaded.every((p) => serverPrints.has(p.fingerprint));
  const unitPhotos = localPhotos.filter((p) => p.unitId === unit.id);

  const setFlag = (key: 'offline' | 'down', value: boolean) => {
    server[key] = value;
    save(key, value);
    if (!value) engine.retryNow();
    bump((n) => n + 1);
  };

  async function addPhoto(bytes: Uint8Array, thumb: string) {
    // 1. queue row + file on disk first, 2. local copy kept for good. Only then does the screen show it.
    const item = await engine.enqueue({ type: 'photo', payload: { unitId: unit.id, takenAt: Date.now() }, file: bytes });
    await photoStore.put({ id: item.id, unitId: unit.id, thumb, fingerprint: item.fingerprint, size: bytes.length, takenAt: Date.now() });
  }

  async function addTestPhotos(count: number) {
    setBusy(`Adding ${count} photos…`);
    const start = unitPhotos.length;
    for (let i = 1; i <= count; i++) {
      const p = await testPhoto(unit.label, start + i);
      await addPhoto(p.bytes, p.thumb);
    }
    setBusy('');
    refresh();
  }

  async function onCamera(files: FileList | null) {
    if (!files?.length) return;
    setBusy('Saving…');
    for (const f of Array.from(files)) {
      const p = await compress(f);
      await addPhoto(p.bytes, p.thumb);
    }
    setBusy('');
    refresh();
  }

  async function saveNote() {
    const target = unitPhotos[0];
    if (!target || !note.trim()) return;
    await engine.enqueue({ type: 'photo-note', payload: { unitId: unit.id, photoId: target.id, text: note } });
    await photoStore.put({ ...target, note: note.trim() });
    setNote('');
    refresh();
  }

  async function saveCondition() {
    if (!condition.trim()) return;
    await engine.enqueue({ type: 'unit-condition', payload: { recordId: unit.id, condition: condition.trim() }, baseVersion: versions.current[unit.id] ?? 0 });
    setCondition('');
    refresh();
  }

  async function scanRoom(scan: RoomScan) {
    const measurements = measureRoom(scan);
    const payload = { unitId: unit.id, room: scan.name, measurements };
    await engine.enqueue({ type: 'room-scan', payload, file: new TextEncoder().encode(JSON.stringify({ ...payload, scan })) });
    const next = { ...rooms, [`${unit.id}/${scan.name}`]: measurements };
    setRooms(next);
    save('rooms', next);
    refresh();
  }

  if (!downloaded) {
    return (
      <main className="shell">
        <header className="top"><h1>Inspection walk</h1></header>
        <section className="card center">
          <h2>Riverside Apartments (test property)</h2>
          <p>50 units on 5 floors. Download it while you have signal, then walk the building offline.</p>
          <button className="primary" onClick={() => { save('property', true); setDownloaded(true); }}>Download property (50 units)</button>
        </section>
      </main>
    );
  }

  return (
    <main className="shell">
      <header className="top">
        <h1>Inspection walk</h1>
        <div className="toggles">
          <button className={server.offline ? 'pill bad' : 'pill ok'} onClick={() => setFlag('offline', !server.offline)} aria-pressed={server.offline}>
            {server.offline ? 'Airplane mode' : 'Online'}
          </button>
          <button className={server.down ? 'pill bad' : 'pill ok'} onClick={() => setFlag('down', !server.down)} aria-pressed={server.down}>
            {server.down ? 'Server down' : 'Server up'}
          </button>
        </div>
      </header>

      <section className="stats" aria-live="polite">
        <div><b>{waiting.length}</b><span>waiting</span></div>
        <div><b>{server.state.files.length}</b><span>on server</span></div>
        <div><b>{server.state.duplicatesPrevented}</b><span>duplicates stopped</span></div>
        <div><b className={allMatch ? 'good' : 'warn'}>{allMatch ? 'match' : 'check'}</b><span>fingerprints</span></div>
      </section>

      <nav className="tabs" role="tablist">
        {(['walk', 'queue', 'rooms', 'server'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {{ walk: 'Walk', queue: `Queue${conflicts.length ? ` (${conflicts.length}!)` : ''}`, rooms: 'Room scan', server: 'Server' }[t]}
          </button>
        ))}
      </nav>

      {tab === 'walk' && (
        <section className="card">
          <label className="field">Unit
            <select value={unit.id} onChange={(e) => { setUnitId(e.target.value); save('unit', e.target.value); }}>
              {UNITS.map((u) => <option key={u.id} value={u.id}>{u.label} · floor {u.floor}</option>)}
            </select>
          </label>
          <div className="row">
            <button className="primary" onClick={() => fileInput.current?.click()} disabled={!!busy}>Take photo</button>
            <button onClick={() => addTestPhotos(20)} disabled={!!busy}>Add 20 test photos</button>
            <input ref={fileInput} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { onCamera(e.target.files); e.target.value = ''; }} />
          </div>
          {busy && <p className="muted">{busy}</p>}
          <p className="muted">{unitPhotos.length} photos in {unit.label}. Each is saved on the device before anything is sent.</p>
          <div className="grid">
            {unitPhotos.slice(0, 24).map((p) => (
              <figure key={p.id} title={p.fingerprint}>
                <img src={p.thumb} alt={`Photo taken ${new Date(p.takenAt).toLocaleTimeString()}`} />
                <figcaption className={waitingKeys.has(p.fingerprint) ? 'wait' : 'done'}>{waitingKeys.has(p.fingerprint) ? 'waiting' : 'confirmed'}</figcaption>
              </figure>
            ))}
          </div>

          <h3>Note on the latest photo</h3>
          <div className="row">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Stain under the window" aria-label="Note on the latest photo" />
            <button onClick={saveNote} disabled={!unitPhotos.length || !note.trim()}>Save note</button>
          </div>
          {unitPhotos[0]?.note && <p className="muted">Latest note: “{unitPhotos[0].note}”</p>}

          <h3>Unit condition</h3>
          <div className="row">
            <input value={condition} onChange={(e) => setCondition(e.target.value)} placeholder="e.g. Water damage in kitchen" aria-label="Unit condition" />
            <button onClick={saveCondition} disabled={!condition.trim()}>Save</button>
          </div>
          <p className="muted">On server: {(server.state.records[unit.id]?.value as { condition?: string } | undefined)?.condition ?? 'nothing yet'}</p>
          <button className="link" onClick={() => { server.editFromAnotherDevice(unit.id, { recordId: unit.id, condition: 'Needs repaint (saved from another phone)' }); bump((n) => n + 1); }}>
            Simulate another inspector editing this unit
          </button>

          <hr />
          <button className="danger" onClick={() => location.reload()}>Force-quit and reopen the app</button>
        </section>
      )}

      {tab === 'queue' && (
        <section className="card">
          {conflicts.map((c) => (
            <div key={c.id} className="conflict">
              <b>Two devices edited {(c.payload as { recordId: string }).recordId}</b>
              <p>Yours: “{(c.payload as { condition: string }).condition}”</p>
              <p>Theirs: “{(c.serverCopy?.value as { condition?: string })?.condition}”</p>
              <div className="row">
                <button className="primary" onClick={async () => { await engine.resolveConflict(c.id, 'mine'); refresh(); }}>Keep mine</button>
                <button onClick={async () => { await engine.resolveConflict(c.id, 'theirs'); refresh(); }}>Keep theirs</button>
              </div>
            </div>
          ))}
          {waiting.length === 0 && conflicts.length === 0 && <p className="muted">Nothing waiting. Everything on this device is confirmed by the server.</p>}
          <ul className="list">
            {waiting.slice(0, 40).map((i) => (
              <li key={i.id}>
                <span><b>{i.type}</b> · {short(i.fingerprint)}{i.file ? ` · ${kb(i.file.length)}` : ''}</span>
                <span className="muted">{i.lastError ? `${i.lastError} · attempt ${i.attempts}` : 'ready to send'}</span>
              </li>
            ))}
          </ul>
          {waiting.length > 40 && <p className="muted">…and {waiting.length - 40} more</p>}
        </section>
      )}

      {tab === 'rooms' && (
        <section className="card">
          <p className="muted">Sample scans in the shape Apple RoomPlan returns. On an iPhone Pro the scan comes from the LiDAR sensor; the maths and the sync below are the same.</p>
          {SAMPLE_ROOMS.map((r) => {
            const m = rooms[`${unit.id}/${r.name}`];
            return (
              <div key={r.name} className="room">
                <div className="row between"><b>{r.name}</b><button onClick={() => scanRoom(r)}>{m ? 'Scan again' : 'Scan room'}</button></div>
                {m && (
                  <dl>
                    <div><dt>Floor</dt><dd>{m.floorAreaSqFt} sq ft</dd></div>
                    <div><dt>Wall paint area</dt><dd>{m.wallPaintAreaSqFt} sq ft</dd></div>
                    <div><dt>Ceiling</dt><dd>{m.ceilingAreaSqFt} sq ft</dd></div>
                    <div><dt>Baseboard</dt><dd>{m.baseboardLengthFt} ft</dd></div>
                  </dl>
                )}
              </div>
            );
          })}
          <p className="muted">Scans are linked to {unit.label} and sync through the same queue as photos.</p>
        </section>
      )}

      {tab === 'server' && (
        <section className="card">
          <div className="row">
            <button onClick={() => { server.dropResponses += 1; bump((n) => n + 1); }}>Kill server mid-upload (next request)</button>
            <button onClick={() => { server.corruptUploads += 1; bump((n) => n + 1); }}>Damage next upload</button>
          </div>
          <p className="muted">Armed: {server.dropResponses} lost response, {server.corruptUploads} damaged upload.</p>
          <p>{server.state.files.length} files stored, one record each. {server.state.duplicatesPrevented} resends recognised and not stored twice.</p>
          <ul className="list">
            {server.state.files.slice(-15).reverse().map((f) => (
              <li key={f.key}><span><b>{f.type}</b> · {short(f.fingerprint)}</span><span className="muted">{kb(f.size)} · {new Date(f.receivedAt).toLocaleTimeString()}</span></li>
            ))}
          </ul>
          <hr />
          <button className="link" onClick={async () => { await resetEverything(); location.reload(); }}>Reset the demo</button>
        </section>
      )}
    </main>
  );
}
