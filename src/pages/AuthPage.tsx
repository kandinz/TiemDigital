import { useEffect } from 'react';
import { ShieldCheck, Zap, LifeBuoy } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { useAuth } from '../lib/authContext.tsx';
import { consumeReturnPath, peekReturnPath } from '../lib/returnPath.ts';
import { useRouter } from '../lib/router.tsx';

const SIGN_IN_ERRORS: Record<string, string> = {
  expired: 'Lượt đăng nhập đã hết hạn. Hãy thử lại.',
  banned: 'Tài khoản của bạn đã bị khóa. Hãy liên hệ admin để được hỗ trợ.',
  unavailable: 'Chưa đăng nhập được. Hãy thử lại sau ít phút.',
};

/** Trang đăng nhập/đăng ký chuyển hướng sang trung tâm tài khoản dùng chung (`/id`). */
export function AuthPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const pendingReturnPath = peekReturnPath();
  const error = SIGN_IN_ERRORS[new URLSearchParams(window.location.search).get('error') ?? ''];

  useEffect(() => {
    if (user) navigate(consumeReturnPath() ?? '/', true);
  }, [user, navigate]);

  return (
    <div className="mx-auto max-w-md py-8 sm:py-14">
      <div className="hero-glow card-surface space-y-6 p-7 text-center sm:p-8">
        <div className="flex justify-center">
          <BrandLogo subtitle="Tài khoản dùng chung với TD Flow" to={null} />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Đăng nhập Tiệm Digital
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Một tài khoản duy nhất dùng chung cho Tiệm Digital và Tiệm Digital Flow.
          </p>
          {pendingReturnPath && (
            <p className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-800 dark:border-cyan-400/25 dark:bg-cyan-400/10 dark:text-cyan-200">
              Đăng nhập xong hệ thống sẽ đưa bạn quay lại sản phẩm đang chọn.
            </p>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2.5 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {/* Link thường chứ không phải Link của router: hai địa chỉ này do máy chủ chuyển sang trang đăng nhập. */}
        <div className="space-y-2.5">
          <a href="/api/auth/login" className="btn-primary block w-full py-2.5 text-sm">
            Đăng nhập
          </a>
          <a href="/api/auth/register" className="btn-secondary block w-full py-2.5 text-sm">
            Tạo tài khoản mới
          </a>
        </div>

        <div className="grid grid-cols-3 gap-2 border-t border-zinc-200/80 pt-5 text-[11px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
          <div className="flex flex-col items-center gap-1">
            <ShieldCheck className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>Bảo mật Hub</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Zap className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>Giao nhanh</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <LifeBuoy className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>Hỗ trợ ticket</span>
          </div>
        </div>
      </div>
    </div>
  );
}
