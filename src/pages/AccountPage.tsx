import React, { useState } from 'react';
import { User, Lock, Palette, Sun, Moon } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth, type AuthUser } from '../lib/authContext.tsx';
import { Link } from '../lib/router.tsx';
import { useTheme } from '../lib/themeContext.tsx';
import { showToast } from '../lib/toast.ts';

/** Trang tài khoản cá nhân kết nối Hub đổi mật khẩu và tùy chọn giao diện sáng/tối. */
export function AccountPage() {
  const { user } = useAuth();
  if (!user) {
    return (
      <div className="card-surface mx-auto max-w-md space-y-3 p-8 text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Vui lòng đăng nhập để quản lý tài khoản.</p>
        <Link to="/auth" className="btn-primary inline-flex px-5 py-2.5 text-sm">
          Đăng nhập
        </Link>
      </div>
    );
  }

  return <AccountForm user={user} />;
}

/** Tách riêng để các ô chỉ được điền khi đã tải xong người dùng. */
function AccountForm({ user }: { user: AuthUser }) {
  const { refreshMe } = useAuth();
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState(user.name);
  const [telegramChatId, setTelegramChatId] = useState(user.telegramChatId ?? '');
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErr(null);
    try {
      await apiRequest('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name, telegramChatId: telegramChatId || null }),
      });
      await refreshMe();
      showToast('Đã cập nhật hồ sơ thành công.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Cập nhật thất bại');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
        Tài khoản của bạn
      </h1>

      <form onSubmit={handleSaveProfile} className="card-surface space-y-4 p-6">
        <div className="flex items-center gap-2 text-base font-semibold text-zinc-950 dark:text-zinc-100">
          <User className="h-4 w-4 text-cyan-600 dark:text-cyan-400" /> Thông tin cá nhân
        </div>
        <div className="text-xs text-zinc-500 dark:text-zinc-400">
          Tên đăng nhập:{' '}
          <strong className="font-mono-num text-zinc-950 dark:text-zinc-100">{user.username}</strong>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Tên hiển thị</label>
          <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} className="input-field" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Telegram Chat ID (tùy chọn nhận thông báo)</label>
          <input
            value={telegramChatId}
            onChange={(e) => setTelegramChatId(e.target.value)}
            placeholder="VD: 123456789"
            className="input-field font-mono-num"
          />
        </div>
        {profileErr && <p className="text-xs text-red-600 dark:text-red-400">{profileErr}</p>}
        <button type="submit" className="btn-primary cursor-pointer px-4 py-2 text-sm">
          Lưu thay đổi
        </button>
      </form>

      <div className="card-surface space-y-3 p-6">
        <div className="flex items-center gap-2 text-base font-semibold text-zinc-950 dark:text-zinc-100">
          <Palette className="h-4 w-4 text-cyan-600 dark:text-cyan-400" /> Giao diện hiển thị
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition-colors ${
              theme === 'light'
                ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700'
                : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
            }`}
          >
            <Sun className="h-4 w-4" /> Sáng
          </button>
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition-colors ${
              theme === 'dark'
                ? 'border-cyan-400 bg-cyan-400/15 text-cyan-300'
                : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
            }`}
          >
            <Moon className="h-4 w-4" /> Tối
          </button>
        </div>
      </div>

      <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-6">
        <div className="flex items-center gap-2 text-base font-semibold text-zinc-950 dark:text-zinc-100">
          <Lock className="h-4 w-4 text-cyan-600 dark:text-cyan-400" /> Mật khẩu &amp; bảo mật
        </div>
        <a href="/api/hub/account" className="btn-secondary px-4 py-2 text-sm">
          Đổi mật khẩu tại Hub
        </a>
      </div>
    </div>
  );
}
