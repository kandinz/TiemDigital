import { useEffect, useState } from 'react';

export interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

type Listener = (items: ToastItem[]) => void;

let nextToastId = 1;
let toasts: ToastItem[] = [];
const listeners = new Set<Listener>();

function emit(): void {
  const snapshot = [...toasts];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

/** Đóng thông báo nổi theo mã định danh. */
export function dismissToast(id: number): void {
  toasts = toasts.filter((item) => item.id !== id);
  emit();
}

/** Hiển thị thông báo nổi tạm thời ở đầu màn hình. */
export function showToast(message: string, tone: ToastItem['tone'] = 'success', durationMs = 3400): void {
  const id = nextToastId++;
  toasts = [...toasts.slice(-3), { id, message, tone }];
  emit();
  window.setTimeout(() => dismissToast(id), durationMs);
}

/** Hiển thị thông báo lỗi nổi từ ngoại lệ hoặc chuỗi thông điệp. */
export function showError(error: unknown, fallback = 'Đã xảy ra lỗi, vui lòng thử lại.'): void {
  const message = error instanceof Error ? error.message : typeof error === 'string' && error ? error : fallback;
  showToast(message, 'error', 4800);
}

/** Đăng ký lắng nghe danh sách thông báo nổi hiện tại. */
export function useToasts(): ToastItem[] {
  const [items, setItems] = useState<ToastItem[]>(toasts);
  useEffect(() => {
    listeners.add(setItems);
    setItems([...toasts]);
    return () => {
      listeners.delete(setItems);
    };
  }, []);
  return items;
}
