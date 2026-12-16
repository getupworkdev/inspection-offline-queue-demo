import { Registry } from './registry';

/** The data types this app syncs. Add a new one here; the engine needs no change. */
export function createRegistry() {
  const registry = new Registry();

  registry.define({
    name: 'photo',
    validate(p) {
      const v = p as { unitId?: string; takenAt?: number };
      if (!v?.unitId || !v.takenAt) throw new Error('A photo needs a unit and a time');
      return { unitId: v.unitId, takenAt: v.takenAt };
    },
  });

  registry.define({
    name: 'unit-condition',
    versioned: true,
    validate(p) {
      const v = p as { recordId?: string; condition?: string };
      if (!v?.recordId || !v.condition) throw new Error('A condition needs a unit and a value');
      return { recordId: v.recordId, condition: v.condition };
    },
  });

  registry.define({
    name: 'room-scan',
    validate(p) {
      const v = p as { unitId?: string; room?: string; measurements?: unknown };
      if (!v?.unitId || !v.room || !v.measurements) throw new Error('A room scan needs a unit, a room and measurements');
      return v;
    },
  });

  // The worked example from docs/adding-a-feature.md: a text note attached to a photo.
  // These lines are the whole of its sync support.
  registry.define({
    name: 'photo-note',
    validate(p) {
      const v = p as { unitId?: string; photoId?: string; text?: string };
      if (!v?.unitId || !v.photoId || !v.text?.trim()) throw new Error('A note needs a unit, a photo and some text');
      return { unitId: v.unitId, photoId: v.photoId, text: v.text.trim() };
    },
  });

  return registry;
}
