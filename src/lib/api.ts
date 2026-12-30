export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const text = await response.text();
  let data: unknown = null;
  let parsedJson = false;
  if (text) {
    if (contentType.includes('application/json')) {
      try {
        data = JSON.parse(text);
        parsedJson = true;
      } catch {
        data = { error: text };
      }
    } else {
      try {
        data = JSON.parse(text);
        parsedJson = true;
      } catch {
        data = { error: text };
      }
    }
  }
  if (!response.ok) {
    const message =
      parsedJson &&
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
  if (text && !parsedJson) {
    throw new Error('Máy chủ API chưa sẵn sàng hoặc trả về dữ liệu không hợp lệ.');
  }
  return data as T;
}

export function generateIdempotencyKey(prefix = 'req'): string {
  const random = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}_${random}`;
}

export interface RequestKey {
  keyFor: (payload: unknown) => string;
  reset: () => void;
}

/**
 * Khóa chống trùng cho một biểu mẫu: gửi lại cùng nội dung thì giữ nguyên khóa để máy chủ nhận ra,
 * nội dung khác thì đổi khóa. Biểu mẫu vẫn mở sau khi thành công thì gọi `reset` để lần sau là một yêu cầu mới.
 */
export function createRequestKey(prefix: string): RequestKey {
  let last: { content: string; key: string } | null = null;
  return {
    keyFor(payload) {
      const content = JSON.stringify(payload);
      if (last?.content !== content) {
        last = { content, key: generateIdempotencyKey(prefix) };
      }
      return last.key;
    },
    reset() {
      last = null;
    },
  };
}
