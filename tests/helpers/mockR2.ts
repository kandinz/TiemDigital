interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
}

export function createMockR2(): R2Bucket {
  const store = new Map<string, StoredObject>();

  return {
    async put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob, options?: R2PutOptions) {
      let bytes: Uint8Array = new Uint8Array(0);
      if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value.slice(0));
      } else if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      }
      const contentType =
        options?.httpMetadata && !(options.httpMetadata instanceof Headers)
          ? options.httpMetadata.contentType ?? 'application/octet-stream'
          : 'application/octet-stream';
      store.set(key, { bytes, contentType });
      return { key, size: bytes.byteLength } as R2Object;
    },
    async get(key: string) {
      const obj = store.get(key);
      if (!obj) return null;
      const copy = new Uint8Array(obj.bytes);
      return {
        key,
        size: copy.byteLength,
        httpMetadata: { contentType: obj.contentType },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(copy);
            controller.close();
          },
        }),
        async arrayBuffer() {
          return copy.buffer;
        },
        async text() {
          return new TextDecoder().decode(copy);
        },
      } as unknown as R2ObjectBody;
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
    async head(key: string) {
      const obj = store.get(key);
      if (!obj) return null;
      return { key, size: obj.bytes.byteLength } as R2Object;
    },
  } as unknown as R2Bucket;
}
