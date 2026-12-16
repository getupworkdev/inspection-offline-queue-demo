import { sha256, sha256OfJson } from './fingerprint';
import type { Registry } from './registry';
import type { QueueItem, QueueStore, Transport } from './types';

export type DrainReport = { confirmed: string[]; failed: string[]; conflicts: string[]; stoppedBy?: string };

const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 5 * 60_000;

export const backoff = (attempts: number) => Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1), MAX_DELAY_MS);

/**
 * The sync engine.
 *
 * Rules it keeps:
 *  1. An item is written to durable storage before enqueue() returns.
 *  2. An item is removed only when the server answers with the same fingerprint
 *     the device computed. A dropped connection, a timeout, a 500 or a mismatch
 *     all leave it in the queue.
 *  3. Every send carries the item's idempotency key, fixed at save time, so the
 *     server can recognise a resend and store nothing twice.
 *  4. A version conflict is kept with both copies. Nothing is overwritten silently.
 */
export class SyncEngine {
  private draining: Promise<DrainReport> | null = null;

  constructor(
    private store: QueueStore,
    private transport: Transport,
    private registry: Registry,
    private now: () => number = Date.now,
    private newId: () => string = () => crypto.randomUUID(),
  ) {}

  async enqueue(input: { type: string; payload: unknown; file?: Uint8Array; baseVersion?: number }): Promise<QueueItem> {
    const payload = this.registry.get(input.type).validate(input.payload);
    const item: QueueItem = {
      id: this.newId(),
      type: input.type,
      createdAt: this.now(),
      payload,
      file: input.file,
      fingerprint: input.file ? await sha256(input.file) : await sha256OfJson(payload),
      baseVersion: input.baseVersion,
      status: 'waiting',
      attempts: 0,
      nextAttemptAt: 0,
    };
    await this.store.put(item);
    return item;
  }

  /** Sends everything that is due, oldest first. Safe to call as often as you like. */
  drain(): Promise<DrainReport> {
    this.draining ??= this.run().finally(() => (this.draining = null));
    return this.draining;
  }

  private async run(): Promise<DrainReport> {
    const report: DrainReport = { confirmed: [], failed: [], conflicts: [] };
    for (const item of await this.store.all()) {
      if (item.status !== 'waiting' || item.nextAttemptAt > this.now()) continue;
      try {
        const result = await this.transport.send({
          type: item.type,
          payload: item.payload,
          file: item.file,
          fingerprint: item.fingerprint,
          baseVersion: item.baseVersion,
          idempotencyKey: `${item.id}.${item.fingerprint}`,
        });
        if (result.status === 'conflict') {
          await this.store.put({ ...item, status: 'conflict', serverCopy: result.current, lastError: undefined });
          report.conflicts.push(item.id);
        } else if (result.fingerprint === item.fingerprint) {
          await this.store.remove(item.id);
          report.confirmed.push(item.id);
        } else {
          await this.retryLater(item, 'Server fingerprint does not match the device');
          report.failed.push(item.id);
        }
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        await this.retryLater(item, reason);
        report.failed.push(item.id);
        report.stoppedBy = reason; // no connection: stop here and keep the order
        break;
      }
    }
    return report;
  }

  private async retryLater(item: QueueItem, reason: string) {
    const attempts = item.attempts + 1;
    await this.store.put({ ...item, attempts, lastError: reason, nextAttemptAt: this.now() + backoff(attempts) });
  }

  /** Make every waiting item due now, e.g. when the connection comes back. */
  async retryNow() {
    for (const item of await this.store.all()) {
      if (item.status === 'waiting' && item.nextAttemptAt > 0) await this.store.put({ ...item, nextAttemptAt: 0 });
    }
  }

  /** The person decides. "mine" resends on top of the server's version; "theirs" drops the local edit. */
  async resolveConflict(id: string, keep: 'mine' | 'theirs') {
    const item = (await this.store.all()).find((i) => i.id === id);
    if (!item || item.status !== 'conflict' || !item.serverCopy) return;
    if (keep === 'theirs') return this.store.remove(id);
    await this.store.put({ ...item, status: 'waiting', baseVersion: item.serverCopy.version, serverCopy: undefined, nextAttemptAt: 0 });
  }

  async counts() {
    const items = await this.store.all();
    return { waiting: items.filter((i) => i.status === 'waiting').length, conflicts: items.filter((i) => i.status === 'conflict').length };
  }
}
