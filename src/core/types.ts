export type ItemStatus = 'waiting' | 'conflict';

export type QueueItem = {
  /** Fixed when the item is saved. Never regenerated, so a resend is recognisable. */
  id: string;
  type: string;
  createdAt: number;
  payload: unknown;
  /** File bytes for items that carry one (photos, room scans). */
  file?: Uint8Array;
  /** SHA-256 of the file, or of the payload when there is no file. */
  fingerprint: string;
  /** For edits to a shared record: the version this device last saw. */
  baseVersion?: number;
  status: ItemStatus;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
  /** Set when the server refused the edit because another device saved first. */
  serverCopy?: { version: number; value: unknown };
};

export type SendRequest = Pick<QueueItem, 'type' | 'payload' | 'file' | 'fingerprint' | 'baseVersion'> & { idempotencyKey: string };

export type SendResult =
  | { status: 'stored'; fingerprint: string }
  | { status: 'conflict'; current: { version: number; value: unknown } };

/** Anything that can deliver an item. Throws when the network or server fails. */
export type Transport = { send(req: SendRequest): Promise<SendResult> };

/** Durable storage for the queue: SQLite on the phone, IndexedDB in this browser demo. */
export type QueueStore = {
  put(item: QueueItem): Promise<void>;
  remove(id: string): Promise<void>;
  /** Oldest first. */
  all(): Promise<QueueItem[]>;
};

export class MemoryStore implements QueueStore {
  private items = new Map<string, QueueItem>();
  async put(item: QueueItem) {
    this.items.set(item.id, structuredClone(item));
  }
  async remove(id: string) {
    this.items.delete(id);
  }
  async all() {
    return [...this.items.values()].map((i) => structuredClone(i)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
}
