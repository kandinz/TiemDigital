import { Link } from '../lib/router.tsx';

interface BrandLogoProps {
  compact?: boolean;
  subtitle?: string;
  to?: string | null;
  onClick?: () => void;
}

/** Logo thương hiệu Tiệm Digital dùng chung biểu tượng khiên-khóa với TD Flow, hỗ trợ theme sáng/tối. */
export function BrandLogo({
  compact = false,
  subtitle = 'Digital Store',
  to = '/',
  onClick,
}: BrandLogoProps) {
  const content = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-950 p-0.5 shadow-sm ring-1 ring-black/10 dark:ring-white/15">
        <img
          src="/logo.png"
          alt="Tiệm Digital"
          width={32}
          height={32}
          className="h-8 w-8 rounded-[10px] object-contain"
        />
      </span>
      {!compact && (
        <span className="flex flex-col whitespace-nowrap leading-tight">
          <span className="text-sm font-bold tracking-tight text-zinc-950 dark:text-zinc-100">
            Tiệm Digital
          </span>
          <span className="bg-gradient-to-r from-cyan-600 via-sky-600 to-violet-600 bg-clip-text text-[11px] font-semibold text-transparent dark:from-cyan-400 dark:via-sky-400 dark:to-violet-400">
            {subtitle}
          </span>
        </span>
      )}
    </>
  );

  if (to === null) {
    return <div className="inline-flex select-none items-center gap-2.5">{content}</div>;
  }

  return (
    <Link
      to={to}
      onClick={onClick}
      title="Về trang chủ Tiệm Digital"
      className="inline-flex select-none items-center gap-2.5 rounded-xl transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500"
    >
      {content}
    </Link>
  );
}
