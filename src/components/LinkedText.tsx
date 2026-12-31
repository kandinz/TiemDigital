import { Fragment } from 'react';

export type TextSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string };

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const SIMPLE_TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?']);
const MATCHING_OPEN_BRACKET: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

/** Đếm số lần xuất hiện của một ký tự đơn trong chuỗi URL để giữ lại cặp ngoặc cân bằng. */
function countOccurrences(value: string, char: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === char) count += 1;
  }
  return count;
}

/** Tách dấu câu cuối câu ra khỏi ứng viên URL nhưng vẫn giữ ngoặc cân bằng thuộc về đường dẫn. */
function stripTrailingUrlPunctuation(rawUrl: string): { candidate: string; trailing: string } {
  let end = rawUrl.length;
  while (end > 0) {
    const ch = rawUrl[end - 1];
    if (SIMPLE_TRAILING_PUNCTUATION.has(ch)) {
      end -= 1;
      continue;
    }
    const open = MATCHING_OPEN_BRACKET[ch];
    if (open) {
      const slice = rawUrl.slice(0, end);
      if (countOccurrences(slice, ch) > countOccurrences(slice, open)) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return {
    candidate: rawUrl.slice(0, end),
    trailing: rawUrl.slice(end),
  };
}

/** Gộp các đoạn văn bản thuần liền kề để kết quả tách gọn và ổn định. */
function pushTextSegment(segments: TextSegment[], value: string): void {
  if (!value) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
    return;
  }
  segments.push({ type: 'text', value });
}

/** Tách văn bản thuần thành các đoạn text và đường dẫn http/https hợp lệ đã được kiểm tra giao thức. */
export function splitTextWithLinks(text: string): TextSegment[] {
  if (!text) return [{ type: 'text', value: '' }];
  const segments: TextSegment[] = [];
  let cursor = 0;
  URL_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null = URL_PATTERN.exec(text);
  while (match !== null) {
    const rawMatch = match[0];
    const start = match.index;
    pushTextSegment(segments, text.slice(cursor, start));

    const { candidate, trailing } = stripTrailingUrlPunctuation(rawMatch);
    let parsed: URL | null = null;
    try {
      const url = new URL(candidate);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname)) {
        parsed = url;
      }
    } catch {
      parsed = null;
    }

    if (parsed) {
      segments.push({ type: 'link', value: candidate, href: parsed.href });
    } else {
      pushTextSegment(segments, candidate);
    }
    pushTextSegment(segments, trailing);

    cursor = start + rawMatch.length;
    match = URL_PATTERN.exec(text);
  }

  pushTextSegment(segments, text.slice(cursor));
  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}

/** Hiển thị văn bản nhiều dòng có tự động ngắt chữ an toàn và biến đường dẫn http/https thành liên kết bấm được. */
export function LinkedText({ text, className }: { text: string; className?: string }) {
  const segments = splitTextWithLinks(text);
  const paragraphClass = `min-w-0 whitespace-pre-line break-words [overflow-wrap:anywhere] ${className ?? ''}`.trim();

  return (
    <p className={paragraphClass}>
      {segments.map((segment, index) =>
        segment.type === 'link' ? (
          <a
            key={index}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-cyan-600 underline decoration-cyan-500/45 underline-offset-2 transition-colors hover:text-cyan-700 dark:text-cyan-400 dark:hover:text-cyan-300"
          >
            {segment.value}
          </a>
        ) : (
          <Fragment key={index}>{segment.value}</Fragment>
        ),
      )}
    </p>
  );
}
