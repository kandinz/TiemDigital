import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  CircleCheck,
  OctagonAlert,
  Search,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { formatCompactVnd, formatVnd } from '../../lib/format.ts';
import { Link } from '../../lib/router.tsx';

export type Tone = 'good' | 'active' | 'warning' | 'critical' | 'idle';

export const ADMIN_CARD_CLASS =
  'rounded-2xl border border-zinc-200/90 bg-white dark:border-zinc-800/80 dark:bg-zinc-900/90';

export const ROW_BUTTON_CLASS =
  'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-cyan-500 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-500 dark:hover:bg-zinc-800';

export const DOT_CLASSES: Record<Tone, string> = {
  good: 'bg-emerald-500 dark:bg-emerald-400',
  active: 'bg-cyan-500 dark:bg-cyan-400',
  warning: 'bg-amber-500 dark:bg-amber-400',
  critical: 'bg-red-500 dark:bg-red-400',
  idle: 'bg-zinc-400 dark:bg-zinc-500',
};

export const BADGE_CLASSES: Record<Tone, string> = {
  good: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
  active: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300',
  warning: 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  critical: 'bg-red-500/15 text-red-700 dark:bg-red-400/15 dark:text-red-300',
  idle: 'bg-zinc-500/12 text-zinc-700 dark:bg-white/10 dark:text-zinc-300',
};

export interface AdminAlertItem {
  level: 'critical' | 'warning';
  title: string;
  detail: string;
  href: string;
}

export interface DailySeriesPoint {
  dayStartMs: number;
  label: string;
  orders: number;
  revenueVnd: number;
  profitVnd: number;
}

/** Nút gạt bật/tắt chuẩn `role="switch"` dùng cho trạng thái sản phẩm, nhà cung cấp và cấu hình. */
export function Switch({
  checked,
  disabled = false,
  label,
  tone = 'good',
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  tone?: 'good' | 'danger' | 'warning';
  onChange: () => void;
}) {
  const checkedClass =
    tone === 'danger'
      ? 'border-rose-500/40 bg-rose-500'
      : tone === 'warning'
        ? 'border-amber-500/40 bg-amber-500'
        : 'border-emerald-500/40 bg-emerald-500';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? checkedClass : 'border-zinc-300 bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800'
      }`}
    >
      <span
        aria-hidden
        className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

/** Nhãn trạng thái có chấm màu đi kèm chữ rõ ràng. */
export function StatusText({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT_CLASSES[tone]}`} />
      {children}
    </span>
  );
}

/** Tiêu đề, mô tả và thanh điều khiển ở đầu mỗi trang quản trị. */
export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="break-words text-xl font-semibold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
          {title}
        </h1>
        {description && (
          <div className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{description}</div>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Một phân vùng nội dung quản trị có tiêu đề và nút hành động phụ. */
export function Section({
  title,
  action,
  className = 'mt-7 min-w-0 sm:mt-8',
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={className}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-100">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Thẻ KPI đồng bộ phong cách TD Flow với biểu tượng màu nhấn và delta so sánh kỳ trước. */
export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'active',
  delta,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  delta?: { pct: number | null; label: string };
}) {
  const iconTone: Record<Tone, string> = {
    good: 'bg-emerald-500/10 text-emerald-600 dark:bg-emerald-400/12 dark:text-emerald-300',
    active: 'bg-cyan-500/10 text-cyan-600 dark:bg-cyan-400/12 dark:text-cyan-300',
    warning: 'bg-amber-500/12 text-amber-600 dark:bg-amber-400/12 dark:text-amber-300',
    critical: 'bg-red-500/12 text-red-600 dark:bg-red-400/12 dark:text-red-300',
    idle: 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-400/12 dark:text-zinc-300',
  };

  return (
    <div className={`${ADMIN_CARD_CLASS} min-w-0 p-4 transition-colors hover:border-zinc-300 sm:p-5 dark:hover:border-zinc-700`}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
        <span className="truncate">{label}</span>
        <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${iconTone[tone]}`}>
          <Icon aria-hidden className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="font-mono-num mt-2.5 break-words text-xl font-semibold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
        {value}
      </div>
      {(delta || sub) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-zinc-500 sm:text-xs dark:text-zinc-400">
          {delta && delta.pct !== null && (
            <span
              className={`inline-flex items-center gap-0.5 font-semibold ${
                delta.pct > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : delta.pct < 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {delta.pct > 0 && <ArrowUp className="h-3 w-3" />}
              {delta.pct < 0 && <ArrowDown className="h-3 w-3" />}
              {delta.pct === 0 ? '0%' : `${delta.pct > 0 ? '+' : ''}${delta.pct}%`}
            </span>
          )}
          {delta ? <span>{delta.label}</span> : sub}
        </div>
      )}
    </div>
  );
}

/** Danh sách cặp tên - giá trị trong một thẻ gọn. */
export function FactList({ facts }: { facts: ReadonlyArray<readonly [label: string, value: ReactNode]> }) {
  return (
    <dl className={`${ADMIN_CARD_CLASS} mt-3 divide-y divide-zinc-200/70 px-4 py-1 text-sm sm:px-5 dark:divide-zinc-800/80`}>
      {facts.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-zinc-500 dark:text-zinc-400">{label}</dt>
          <dd className="text-right font-medium tabular-nums text-zinc-950 dark:text-zinc-100">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Khung hiển thị danh sách cảnh báo có thể bấm để chuyển thẳng tới trang xử lý. */
export function AlertList({ alerts }: { alerts: AdminAlertItem[] }) {
  if (alerts.length === 0) {
    return (
      <p className={`${ADMIN_CARD_CLASS} mt-5 flex items-center gap-2.5 px-4 py-3.5 text-sm text-zinc-700 sm:px-5 dark:text-zinc-300`}>
        <CircleCheck aria-hidden className="h-4.5 w-4.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
        Hệ thống đang hoạt động bình thường, không có cảnh báo nào.
      </p>
    );
  }
  return (
    <section aria-label="Cảnh báo" className={`${ADMIN_CARD_CLASS} mt-5 px-4 py-3.5 sm:px-5 sm:py-4`}>
      <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
        {alerts.length} cảnh báo cần xem
      </h2>
      <ul className="mt-1 divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
        {alerts.map((alert) => {
          const critical = alert.level === 'critical';
          const Icon = critical ? OctagonAlert : TriangleAlert;
          return (
            <li key={alert.title}>
              <Link
                to={alert.href}
                className="group -mx-2 flex items-start justify-between gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
              >
                <div className="flex min-w-0 gap-3">
                  <Icon
                    aria-hidden
                    className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${
                      critical ? 'text-red-500 dark:text-red-400' : 'text-amber-500 dark:text-amber-400'
                    }`}
                  />
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-zinc-950 group-hover:text-cyan-700 dark:text-zinc-100 dark:group-hover:text-cyan-300">
                      {alert.title}
                    </p>
                    <p className="mt-0.5 break-words text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                      {alert.detail}
                    </p>
                  </div>
                </div>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Khung chờ dữ liệu có skeleton giữ sẵn chỗ tránh giật giao diện. */
export function Loading({ label = 'Đang tải dữ liệu...' }: { label?: string }) {
  return (
    <div role="status" className={`${ADMIN_CARD_CLASS} mt-5 p-5`}>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">{label}</p>
      <div aria-hidden className="mt-5 space-y-3.5 motion-safe:animate-pulse">
        {['w-full', 'w-11/12', 'w-4/5', 'w-full', 'w-3/4'].map((width, index) => (
          <div key={index} className={`h-4 rounded-md bg-zinc-200 dark:bg-zinc-800 ${width}`} />
        ))}
      </div>
    </div>
  );
}

/** Thông báo lỗi tải dữ liệu kèm nút thử lại. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="mt-5 rounded-2xl border border-red-500/25 bg-red-500/10 px-5 py-4 text-sm text-red-700 dark:text-red-300"
    >
      {message}{' '}
      <button type="button" onClick={onRetry} className="cursor-pointer font-semibold underline underline-offset-4">
        Thử lại
      </button>
    </div>
  );
}

/** Khung trạng thái trống kèm nút hành động tùy chọn. */
export function EmptyState({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className={`${ADMIN_CARD_CLASS} mt-5 flex flex-col items-center gap-3 px-5 py-12 text-center text-sm text-zinc-500 dark:text-zinc-400`}>
      <p>{message}</p>
      {children}
    </div>
  );
}

/** Thanh phân trang gọn, tự ẩn khi chỉ có 1 trang. */
export function Pager({
  page,
  pageCount,
  onChange,
}: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
}) {
  if (pageCount <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-xs text-zinc-500 sm:justify-end dark:text-zinc-400">
      <button
        type="button"
        className={ROW_BUTTON_CLASS}
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Trang trước
      </button>
      <span className="font-mono-num">
        {page} / {pageCount}
      </span>
      <button
        type="button"
        className={ROW_BUTTON_CLASS}
        disabled={page >= pageCount}
        onClick={() => onChange(page + 1)}
      >
        Trang sau
      </button>
    </div>
  );
}

export type SortValue = string | number | boolean | null | undefined;
export type SortDirection = 'asc' | 'desc';

export interface SortState {
  column: number;
  direction: SortDirection;
}

/** So sánh hai giá trị khi sắp xếp bảng; giá trị rỗng luôn xếp cuối. */
export function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const left = typeof a === 'number' && Number.isNaN(a) ? null : (a ?? null);
  const right = typeof b === 'number' && Number.isNaN(b) ? null : (b ?? null);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;

  const factor = direction === 'asc' ? 1 : -1;
  if (typeof left === 'number' && typeof right === 'number') return (left - right) * factor;
  if (typeof left === 'boolean' && typeof right === 'boolean') return (Number(left) - Number(right)) * factor;
  return String(left).localeCompare(String(right), 'vi', { numeric: true, sensitivity: 'base' }) * factor;
}

/** Quản lý trạng thái sắp xếp 3 bước (tăng -> giảm -> mặc định) cho bảng dữ liệu. */
export function useTableSort<T>(
  rows: readonly T[],
  sorters: ReadonlyArray<((row: T) => SortValue) | null | undefined>,
) {
  const [sort, setSort] = useState<SortState | null>(null);

  const toggle = (column: number) => {
    if (!sorters[column]) return;
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: 'asc' };
      return current.direction === 'asc' ? { column, direction: 'desc' } : null;
    });
  };

  const sorter = sort ? sorters[sort.column] : undefined;
  const sorted =
    sort && sorter
      ? [...rows].sort((a, b) => compareSortValues(sorter(a), sorter(b), sort.direction))
      : rows;

  return { rows: sorted, sort, toggle };
}

export interface Column {
  label: string;
  numeric?: boolean;
  hidden?: boolean;
  sortable?: boolean;
}

/** Bảng dữ liệu chuẩn khu quản trị hỗ trợ sắp xếp cột và chỉ báo cuộn ngang trên màn hẹp. */
export function DataTable({
  columns,
  minWidth,
  className = 'mt-3',
  embedded = false,
  sort,
  onSort,
  children,
}: {
  columns: Column[];
  minWidth: number;
  className?: string;
  embedded?: boolean;
  sort?: SortState | null;
  onSort?: (column: number) => void;
  children: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEdge, setScrollEdge] = useState({ left: false, right: false });

  const updateScrollEdge = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollEdge((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    updateScrollEdge();
    const el = scrollerRef.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateScrollEdge);
      return () => window.removeEventListener('resize', updateScrollEdge);
    }
    const observer = new ResizeObserver(updateScrollEdge);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateScrollEdge, minWidth, columns.length]);

  const outerClass = embedded
    ? 'relative overflow-hidden'
    : `relative overflow-hidden ${ADMIN_CARD_CLASS} ${className}`;

  return (
    <div className={outerClass}>
      <div ref={scrollerRef} onScroll={updateScrollEdge} className="scrollbar-thin relative overflow-x-auto">
        <table
          className="w-full text-left text-sm [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5"
          style={{ minWidth }}
        >
          <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/55 dark:text-zinc-400">
            <tr>
              {columns.map(({ label, numeric, hidden, sortable }, index) => {
                const canSort = Boolean(onSort) && !hidden && sortable !== false;
                const isSorted = canSort && sort?.column === index;
                const direction = isSorted ? sort.direction : null;
                const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown;
                return (
                  <th
                    key={label}
                    aria-sort={
                      canSort
                        ? direction === 'asc'
                          ? 'ascending'
                          : direction === 'desc'
                            ? 'descending'
                            : 'none'
                        : undefined
                    }
                    className={`whitespace-nowrap py-3 pr-4 font-medium ${numeric ? 'text-right' : ''}`}
                  >
                    {hidden ? (
                      <span className="sr-only">{label}</span>
                    ) : canSort ? (
                      <button
                        type="button"
                        onClick={() => onSort?.(index)}
                        className={`group inline-flex cursor-pointer select-none items-center gap-1 transition-colors hover:text-zinc-950 dark:hover:text-zinc-100 ${
                          isSorted ? 'text-cyan-700 dark:text-cyan-300' : ''
                        }`}
                      >
                        <span>{label}</span>
                        <Icon
                          aria-hidden
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSorted ? 'text-cyan-600 dark:text-cyan-400' : 'opacity-40 group-hover:opacity-100'
                          }`}
                        />
                      </button>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80 [&>tr]:transition-colors [&>tr:hover]:bg-zinc-50 dark:[&>tr:hover]:bg-white/[0.035]">
            {children}
          </tbody>
        </table>
      </div>
      {scrollEdge.left && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-white/90 to-transparent dark:from-zinc-950/75"
        />
      )}
      {scrollEdge.right && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-white/90 to-transparent dark:from-zinc-950/80"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-2 top-2.5 inline-flex items-center gap-0.5 rounded-full border border-zinc-200 bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 shadow dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-300"
          >
            Cuộn
            <ChevronRight className="h-3 w-3" />
          </span>
        </>
      )}
    </div>
  );
}

/** Thanh tìm kiếm và ô lọc thả xuống dùng chung trên các trang danh sách quản trị. */
export function ListSearchInput({
  value,
  onChange,
  placeholder = 'Tìm kiếm...',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative min-w-0 flex-1 sm:max-w-xs ${className}`}>
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="input-field w-full pl-9"
      />
    </div>
  );
}

/** Biểu đồ cột doanh thu & lợi nhuận 14 ngày theo phong cách TD Flow, có tooltip và xem dạng bảng. */
export function DailyRevenueChart({ days }: { days: DailySeriesPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const highest = Math.max(1, ...days.map((d) => Math.max(d.revenueVnd, d.profitVnd)));
  const current = active === null ? undefined : days[active];
  const hasData = days.some((d) => d.revenueVnd > 0 || d.orders > 0);

  const moveByKey = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    setActive((index) => Math.min(days.length - 1, Math.max(0, (index ?? days.length - 1) + step)));
  };

  if (!hasData) {
    return (
      <p className="py-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Chưa có đơn hàng đã thanh toán trong 14 ngày qua.
      </p>
    );
  }

  return (
    <div>
      <ul className="flex flex-wrap gap-4 text-xs text-zinc-500 dark:text-zinc-400">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-cyan-500 dark:bg-cyan-400" />
          Doanh thu
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-emerald-500 dark:bg-emerald-400" />
          Lợi nhuận gộp
        </li>
      </ul>

      <div className="mt-4 flex gap-3">
        <div
          aria-hidden
          className="font-mono-num flex h-44 flex-col justify-between text-right text-[11px] leading-none text-zinc-400"
        >
          <span>{formatCompactVnd(highest)}</span>
          <span>{formatCompactVnd(highest / 2)}</span>
          <span>0₫</span>
        </div>

        <div className="min-w-0 flex-1">
          <div
            role="group"
            aria-label="Biểu đồ doanh thu 14 ngày, dùng phím mũi tên trái phải để xem từng ngày"
            tabIndex={0}
            onKeyDown={moveByKey}
            onFocus={() => setActive((index) => index ?? days.length - 1)}
            onBlur={() => setActive(null)}
            onPointerLeave={() => setActive(null)}
            className="relative flex h-44 items-end gap-1 rounded-sm border-b border-zinc-300 bg-[linear-gradient(to_bottom,rgba(161,161,170,0.22)_1px,transparent_1px)] bg-[length:100%_50%] outline-offset-4 focus-visible:outline-2 focus-visible:outline-cyan-500 dark:border-zinc-700"
          >
            {days.map((day, index) => (
              <div
                key={day.dayStartMs}
                onPointerEnter={() => setActive(index)}
                onClick={() => setActive((cur) => (cur === index ? null : index))}
                className={`flex h-full flex-1 cursor-pointer items-end justify-center gap-0.5 rounded-t px-0.5 transition-colors ${
                  active === index ? 'bg-zinc-200/50 dark:bg-white/[0.06]' : ''
                }`}
              >
                {day.revenueVnd > 0 && (
                  <div
                    className="w-full max-w-3 rounded-t bg-cyan-500 dark:bg-cyan-400"
                    style={{ height: `${Math.max(4, (day.revenueVnd / highest) * 100)}%` }}
                  />
                )}
                {day.profitVnd > 0 && (
                  <div
                    className="w-full max-w-3 rounded-t bg-emerald-500 dark:bg-emerald-400"
                    style={{ height: `${Math.max(4, (day.profitVnd / highest) * 100)}%` }}
                  />
                )}
              </div>
            ))}

            {current && active !== null && (
              <div
                role="status"
                className="pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs shadow-xl dark:border-zinc-700 dark:bg-zinc-950"
                style={
                  active < days.length / 2
                    ? { left: `${(active / days.length) * 100}%` }
                    : { right: `${((days.length - 1 - active) / days.length) * 100}%` }
                }
              >
                <p className="font-semibold text-zinc-950 dark:text-zinc-100">
                  Ngày {current.label} ({current.orders} đơn)
                </p>
                <p className="mt-1 flex items-center justify-between gap-4 text-zinc-600 dark:text-zinc-300">
                  <span>Doanh thu</span>
                  <strong className="font-mono-num text-cyan-700 dark:text-cyan-300">
                    {formatVnd(current.revenueVnd)}
                  </strong>
                </p>
                <p className="flex items-center justify-between gap-4 text-zinc-600 dark:text-zinc-300">
                  <span>Lợi nhuận</span>
                  <strong className="font-mono-num text-emerald-700 dark:text-emerald-300">
                    {formatVnd(current.profitVnd)}
                  </strong>
                </p>
              </div>
            )}
          </div>

          <div aria-hidden className="mt-2 flex text-[11px] tabular-nums text-zinc-400">
            {days.map((day, index) => (
              <span key={day.dayStartMs} className="flex-1 truncate text-center">
                {index % 2 === 0 || index === days.length - 1 ? day.label : ''}
              </span>
            ))}
          </div>
        </div>
      </div>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200">
          Xem dạng bảng
        </summary>
        <DataTable
          minWidth={360}
          columns={[
            { label: 'Ngày' },
            { label: 'Số đơn', numeric: true },
            { label: 'Doanh thu', numeric: true },
            { label: 'Lợi nhuận', numeric: true },
          ]}
        >
          {days
            .filter((d) => d.orders > 0 || d.revenueVnd > 0)
            .map((d) => (
              <tr key={d.dayStartMs}>
                <td className="py-2 pr-4 font-medium">{d.label}</td>
                <td className="font-mono-num py-2 pr-4 text-right">{d.orders}</td>
                <td className="font-mono-num py-2 pr-4 text-right">{formatVnd(d.revenueVnd)}</td>
                <td className="font-mono-num py-2 text-right">{formatVnd(d.profitVnd)}</td>
              </tr>
            ))}
        </DataTable>
      </details>
    </div>
  );
}
