import { useEffect } from 'react';
import { useAuth } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

const SIGN_IN_ERRORS: Record<string, string> = {
  expired: 'Lượt đăng nhập đã hết hạn. Hãy thử lại.',
  banned: 'Tài khoản của bạn đã bị khóa. Hãy liên hệ admin để được hỗ trợ.',
  unavailable: 'Chưa đăng nhập được. Hãy thử lại sau ít phút.',
};

export function AuthPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const error = SIGN_IN_ERRORS[new URLSearchParams(window.location.search).get('error') ?? ''];

  useEffect(() => {
    if (user) navigate('/', true);
  }, [user, navigate]);

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="card-surface p-6 space-y-4 text-center">
        <h1 className="text-lg font-bold text-[#0F172A]">Đăng nhập Tiệm Digital</h1>
        {error && (
          <div role="alert" className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-3 py-2 text-sm text-[#9B1C1C]">
            {error}
          </div>
        )}
        {/* Link thường chứ không phải Link của router: hai địa chỉ này do máy chủ chuyển sang trang đăng nhập. */}
        <a href="/api/auth/login" className="btn-primary block w-full py-2.5 text-sm">Đăng nhập</a>
        <a href="/api/auth/register" className="btn-secondary block w-full py-2.5 text-sm">Tạo tài khoản</a>
      </div>
    </div>
  );
}
