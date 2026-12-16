# Offline inspection queue (demo)

A working model of the hard part of an offline-first inspection app: **a photo queue that cannot lose
or duplicate anything**, whatever happens to the app, the phone, the network or the server.

**Try it:** https://getupworkdev.github.io/inspection-offline-queue-demo/ (best on a phone)

![The walk: photos taken in airplane mode, the app force-quit, the server killed mid-upload, everything confirmed](docs/media/walk.gif)

![Screens: offline queue, a lost response being retried, the server's records, a conflict between two devices, room measurements, confirmed photos](docs/media/screens.png)

> Demo only. "Riverside Apartments" and its 50 units are made up. The server is a stand-in that runs
> in the page so the failure switches work without a backend. LiDAR capture needs an iPhone Pro, so
> the room scans here are sample data in the shape Apple RoomPlan returns; the measurement maths is real.

## Run the acceptance walk yourself

1. **Download** the 50-unit test property.
2. Tap **Online** to switch to **Airplane mode**. Tap **Add 20 test photos** a few times (or **Take
   photo** on a phone), and save a note. The *waiting* counter climbs; nothing is sent.
3. Tap **Force-quit and reopen the app**. Everything is still there.
4. Open **Server** and tap **Kill server mid-upload**, then switch back **Online**. The server stores
   the first file and "dies" before answering. The item stays queued, is sent again, and the server
   recognises the resend: *duplicates stopped* goes to 1, and each file is on the server exactly once.
5. *waiting* reaches **0** and *fingerprints* reads **match**.
6. On **Walk**, tap **Simulate another inspector editing this unit**, then save a condition yourself.
   **Queue** shows both versions and lets the person choose. Nothing is overwritten silently.
7. **Room scan**: floor area, wall paint area minus doors and windows, ceiling area and baseboard
   length, in sq ft and ft. Scans go through the same queue.

## The rules the queue keeps

| Rule | Where |
|---|---|
| An item is on disk before the screen says it is saved | `SyncEngine.enqueue` |
| An item leaves the queue only when the server returns the **same SHA-256** the device computed | `SyncEngine.run` |
| Every send carries an idempotency key fixed at save time, so a resend stores nothing twice | `SyncEngine.run`, `FakeServer.send` |
| A dropped connection, timeout, server error or damaged upload leaves the item queued, with backoff | `SyncEngine.retryLater` |
| Two devices editing the same record: both copies are kept and shown | `SyncEngine.resolveConflict` |
| Nothing is deleted automatically, on the device or the server | by design |

```bash
npm install
npm test        # 14 tests: the scenarios above, plus the room maths
npm run dev
```

The tests cover: 150 photos taken offline surviving an app kill; server fingerprints matching the
device; the server dying after storing but before answering; the server being down; a damaged upload;
retry backoff; a conflict held with both copies and resolved either way; a new data type syncing
after one registry entry; invalid data refused; and room measurements for rectangular and L-shaped
rooms, including the 2% tolerance check.

## Layout

```
src/core/     plain TypeScript, no UI or platform imports. This is what moves into the app.
  queue.ts          the sync engine
  registry.ts       the extension point: how a data type is declared
  types-catalog.ts  the data types this app syncs (photo, photo-note, unit-condition, room-scan)
  fingerprint.ts    SHA-256 and stable JSON
  room.ts           room measurements in US units
  fake-server.ts    the stand-in backend with failure switches
src/web/      this browser demo: IndexedDB storage, photo compression, screens
tests/        the acceptance scenarios
docs/adding-a-feature.md
```

## From this demo to the iPhone app

The engine talks to two small interfaces, `QueueStore` and `Transport`. In the React Native (Expo)
app they are backed by:

| Here | In the app |
|---|---|
| IndexedDB | `expo-sqlite` (WAL mode) for the queue, `expo-file-system` for photo files |
| Stand-in server in the page | Supabase Edge Function + private Storage + a Postgres row per file |
| Sync loop on a timer | iOS background upload sessions, so uploads continue when the app is closed |
| Generated test photos / file picker | Camera, plus a copy saved to a dedicated Photos album before any upload |
| Sample room scans | A small Swift module around Apple RoomPlan that outputs the same wall and opening data |

Adding a feature: see [docs/adding-a-feature.md](docs/adding-a-feature.md).

## Licence

MIT, see [LICENSE](LICENSE).
