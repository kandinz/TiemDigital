interface StoredKvEntry {
  value: Uint8Array;
  metadata?: unknown;
}

export function createMockKV(): KVNamespace {
  const store = new Map<string, StoredKvEntry>();

  const toBytes = (value: string | ArrayBuffer | ArrayBufferView | ReadableStream): Uint8Array => {
    if (typeof value === 'string') return new TextEncoder().encode(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    }
    return new Uint8Array(0);
  };

  const readAs = (entry: StoredKvEntry | undefined, type?: string) => {
    if (!entry) return null;
    if (type === 'arrayBuffer') {
      return entry.value.buffer.slice(entry.value.byteOffset, entry.value.byteOffset + entry.value.byteLength);
    }
    if (type === 'json') {
      return JSON.parse(new TextDecoder().decode(entry.value));
    }
    return new TextDecoder().decode(entry.value);
  };

  return {
    async put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream, options?: KVNamespacePutOptions) {
      store.set(key, { value: toBytes(value), metadata: options?.metadata });
    },
    async get(key: string, optionsOrType?: string | { type?: string }) {
      const type = typeof optionsOrType === 'string' ? optionsOrType : optionsOrType?.type;
      return readAs(store.get(key), type);
    },
    async getWithMetadata(key: string, optionsOrType?: string | { type?: string }) {
      const entry = store.get(key);
      const type = typeof optionsOrType === 'string' ? optionsOrType : optionsOrType?.type;
      return {
        value: readAs(entry, type),
        metadata: entry?.metadata ?? null,
        cacheStatus: null,
      };
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list() {
      return {
        keys: Array.from(store.keys()).map((name) => ({ name })),
        list_complete: true,
        cacheStatus: null,
      };
    },
  } as unknown as KVNamespace;
}
