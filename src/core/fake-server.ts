import { sha256, sha256OfJson } from './fingerprint';
import type { SendRequest, SendResult, Transport } from './types';

export type StoredFile = { key: string; type: string; fingerprint: string; size: number; receivedAt: number; payload: unknown };
export type ServerState = { files: StoredFile[]; records: Record<string, { version: number; value: unknown }>; duplicatesPrevented: number };

/**
 * A stand-in for the backend with the failure modes the acceptance tests describe.
 * It fingerprints what it actually received, stores one record per idempotency key,
 * and version-checks edits. In production this is a Supabase Edge Function in front
 * of private storage and a Postgres table.
 */
export class FakeServer implements Transport {
  /** No connection at all: nothing reaches the server. */
  offline = false;
  /** Server process is down: requests fail. */
  down = false;
  /** Number of requests that are stored but whose response is lost (killed mid-upload). */
  dropResponses = 0;
  /** Number of uploads that arrive damaged. */
  corruptUploads = 0;

  state: ServerState = { files: [], records: {}, duplicatesPrevented: 0 };

  constructor(private now: () => number = Date.now, private onChange: (s: ServerState) => void = () => {}) {}

  async send(req: SendRequest): Promise<SendResult> {
    if (this.offline) throw new Error('No connection');
    if (this.down) throw new Error('Server unavailable');

    const existing = this.state.files.find((f) => f.key === req.idempotencyKey);
    if (existing && existing.fingerprint === req.fingerprint) {
      // A resend of something already stored: answer again, store nothing.
      this.state.duplicatesPrevented++;
      this.onChange(this.state);
      return { status: 'stored', fingerprint: existing.fingerprint };
    }

    const recordId = (req.payload as { recordId?: string } | null)?.recordId;
    if (req.baseVersion !== undefined && recordId) {
      const current = this.state.records[recordId] ?? { version: 0, value: null };
      if (current.version !== req.baseVersion) return { status: 'conflict', current };
      this.state.records[recordId] = { version: current.version + 1, value: req.payload };
    }

    let bytes = req.file;
    if (bytes && this.corruptUploads > 0) {
      this.corruptUploads--;
      bytes = bytes.slice(0, Math.max(1, Math.floor(bytes.length / 2)));
    }
    const fingerprint = bytes ? await sha256(bytes) : await sha256OfJson(req.payload);
    const file: StoredFile = { key: req.idempotencyKey, type: req.type, fingerprint, size: bytes?.length ?? 0, receivedAt: this.now(), payload: req.payload };
    // A damaged earlier attempt for the same key is replaced, never kept beside the good one.
    this.state.files = [...this.state.files.filter((f) => f.key !== req.idempotencyKey), file];
    this.onChange(this.state);

    if (this.dropResponses > 0) {
      this.dropResponses--;
      throw new Error('Connection lost before the server answered');
    }
    return { status: 'stored', fingerprint };
  }

  /** Another device saves the record first. */
  editFromAnotherDevice(recordId: string, value: unknown) {
    const current = this.state.records[recordId] ?? { version: 0, value: null };
    this.state.records[recordId] = { version: current.version + 1, value };
    this.onChange(this.state);
  }
}
