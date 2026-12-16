# How to add a feature

The sync code (`src/core/queue.ts`) does not know what a photo, a note or a room scan is. It carries
"items" of a named type. So a new piece of data that must work offline needs **no change to the sync
code**. The worked example below is the one already in the repo: a text note attached to a photo.

## 1. Declare the data type (one place)

`src/core/types-catalog.ts`:

```ts
registry.define({
  name: 'photo-note',
  validate(p) {
    const v = p as { unitId?: string; photoId?: string; text?: string };
    if (!v?.unitId || !v.photoId || !v.text?.trim()) throw new Error('A note needs a unit, a photo and some text');
    return { unitId: v.unitId, photoId: v.photoId, text: v.text.trim() };
  },
});
```

`validate` is the gate: bad data is refused before it reaches the queue. For an edit to a shared
record that two people might change (like a unit's condition), add `versioned: true` and pass
`baseVersion` when saving; the server then refuses a stale edit and the app shows both copies.

## 2. Save it from a screen

```ts
await engine.enqueue({ type: 'photo-note', payload: { unitId, photoId, text } });
```

That is all a screen does. It never calls the network. From here the item is on disk, survives an
app kill, is sent when there is a connection, retried on failure, and removed only when the server
confirms the same fingerprint. To attach a file (a markup image, a scan), pass `file: bytes`.

## 3. Receive it on the server

The server gets `{ type, payload, fingerprint, idempotencyKey }` (and the file, if any). Add a case
for the new `type` that stores the payload, keyed by `idempotencyKey` so a resend is harmless.

## 4. Test it

Copy the "extension point" test in `tests/queue.test.ts`, change the type name and payload, run
`npm test`.

## Adding a screen

Screens live in the UI layer and read and write through the engine and the local stores only. Add
the screen, call `engine.enqueue` for anything it saves, and read local data for anything it shows.
