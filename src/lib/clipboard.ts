/** Sao chép văn bản vào clipboard, tự động dự phòng bằng execCommand khi WebView chặn Clipboard API. */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Tiếp tục rơi xuống cơ chế dự phòng cho trình duyệt trong Zalo/Messenger/Facebook.
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('Không thể sao chép vào bộ nhớ tạm.');
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
  if (!ok) {
    throw new Error('Không thể sao chép vào bộ nhớ tạm.');
  }
}
