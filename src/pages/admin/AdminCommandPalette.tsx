import { ArrowUpRight, CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Modal } from '../../components/Modal.tsx';
import { useRouter } from '../../lib/router.tsx';
import {
  ADMIN_NAV_ITEMS,
  describeAdminBadges,
  type AdminBadgeSnapshot,
} from './adminNav.ts';
import { BADGE_CLASSES, DOT_CLASSES } from './adminParts.tsx';

function foldVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const STORE_ENTRY = {
  to: '/',
  label: 'Về cửa hàng',
  group: 'Khác',
  icon: ArrowUpRight,
  keywords: 'store shop cua hang trang chu home',
};

/** Hộp tìm nhanh và nhảy tới trang quản trị bất kỳ bằng Ctrl/Cmd + K. */
export function AdminCommandPalette({
  open,
  snapshot,
  onClose,
}: {
  open: boolean;
  snapshot: AdminBadgeSnapshot | undefined;
  onClose: () => void;
}) {
  if (!open) return null;
  return <AdminCommandPaletteDialog snapshot={snapshot} onClose={onClose} />;
}

function AdminCommandPaletteDialog({
  snapshot,
  onClose,
}: {
  snapshot: AdminBadgeSnapshot | undefined;
  onClose: () => void;
}) {
  const { navigate } = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const badges = useMemo(() => (snapshot ? describeAdminBadges(snapshot) : {}), [snapshot]);
  const allItems = useMemo(() => [...ADMIN_NAV_ITEMS, STORE_ENTRY], []);

  const results = useMemo(() => {
    const term = foldVietnamese(query.trim());
    if (!term) return allItems;
    return allItems.filter((item) =>
      foldVietnamese(`${item.label} ${item.group} ${item.keywords}`).includes(term),
    );
  }, [allItems, query]);

  const safeActiveIndex = results.length === 0 ? 0 : Math.min(activeIndex, results.length - 1);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const selectItem = (to: string) => {
    onClose();
    navigate(to);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length > 0) setActiveIndex((cur) => (cur + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length > 0) setActiveIndex((cur) => (cur - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      const target = results[safeActiveIndex];
      if (target) {
        event.preventDefault();
        selectItem(target.to);
      }
    }
  };

  return (
    <Modal title="Tìm nhanh trang quản trị" onClose={onClose} size="md" dismissOnBackdrop>
      <div className="space-y-3" onKeyDown={handleKeyDown}>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
          />
          <input
            ref={inputRef}
            type="search"
            aria-label="Tìm trang quản trị"
            placeholder="Nhập tên trang (ví dụ: nhà cung cấp, đơn hàng, sổ cái...)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            className="input-field py-2.5 pl-9"
          />
        </div>

        {results.length === 0 ? (
          <p className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/50 dark:text-zinc-400">
            Không tìm thấy trang phù hợp.
          </p>
        ) : (
          <ul
            role="listbox"
            aria-label="Kết quả tìm nhanh"
            className="scrollbar-thin max-h-[52dvh] space-y-1 overflow-y-auto pr-0.5"
          >
            {results.map((item, index) => {
              const Icon = item.icon;
              const badge = badges[item.to];
              const isSelected = index === safeActiveIndex;
              return (
                <li key={item.to} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectItem(item.to)}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${
                      isSelected
                        ? 'bg-cyan-500/12 text-zinc-950 ring-1 ring-inset ring-cyan-500/35 dark:bg-white/10 dark:text-white dark:ring-cyan-400/40'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/5'
                    }`}
                  >
                    <Icon
                      aria-hidden
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-cyan-600 dark:text-cyan-400' : 'text-zinc-400'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.label}</span>
                      <span className="block text-[11px] text-zinc-500">{item.group}</span>
                    </div>
                    {badge &&
                      (badge.text ? (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${BADGE_CLASSES[badge.tone]}`}
                        >
                          {badge.text}
                        </span>
                      ) : (
                        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASSES[badge.tone]}`} />
                      ))}
                    {isSelected && <CornerDownLeft aria-hidden className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <p className="hidden items-center justify-between border-t border-zinc-200 pt-2.5 text-[11px] text-zinc-500 sm:flex dark:border-zinc-800/80">
          <span>Dùng phím ↑ ↓ để chọn, Enter để mở</span>
          <span>Esc để đóng</span>
        </p>
      </div>
    </Modal>
  );
}
