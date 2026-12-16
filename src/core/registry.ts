/**
 * The extension point. A data type is described once, here, and the sync engine
 * carries it without knowing anything else about it. Adding a type never means
 * editing queue.ts.
 */
export type DataType<T> = {
  name: string;
  /** Throws if the payload is not valid; returns the cleaned payload to store. */
  validate(payload: unknown): T;
  /** True for edits to a shared record, which are version-checked on the server. */
  versioned?: boolean;
};

export class Registry {
  private types = new Map<string, DataType<unknown>>();

  define<T>(type: DataType<T>): DataType<T> {
    if (this.types.has(type.name)) throw new Error(`Data type "${type.name}" is already defined`);
    this.types.set(type.name, type as DataType<unknown>);
    return type;
  }

  get(name: string): DataType<unknown> {
    const t = this.types.get(name);
    if (!t) throw new Error(`Unknown data type "${name}". Define it in the registry first.`);
    return t;
  }

  names() {
    return [...this.types.keys()];
  }
}
