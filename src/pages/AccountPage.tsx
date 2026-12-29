import React, { useState } from 'react';
import { User, Lock } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth, type AuthUser } from '../lib/authContext.tsx';
import { Link } from '../lib/router.tsx';

export function AccountPage() {
  const { user } = useAuth();
  if (!user) {
    return (
      <div className="card-surface mx-auto max-w-md p-8 text-center space-y-3">
        <p className="text-sm text-[#526075]">Vui lòng đăng nhập để quản lý tài khoản.</p>
        <Link to="/auth" className="btn-primary inline-flex px-4 py-2 text-sm">Đăng nhập</Link>
      </div>
    );
  }

  return <AccountForm user={user} />;
}

/** Tách riêng để các ô chỉ được điền khi đã tải xong người dùng. */
function AccountForm({ user }: { user: AuthUser }) {
  const { refreshMe } = useAuth();
  const [name, setName] = useState(user.name);
  const [telegramChatId, setTelegramChatId] = useState(user.telegramChatId ?? '');
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileErr(null);
    try {
      await apiRequest('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name, telegramChatId: telegramChatId || null }),
      });
      await refreshMe();
      setProfileMsg('Đã cập nhật hồ sơ thành công.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Cập nhật thất bại');
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-xl font-bold text-[#0F172A]">Tài khoản của bạn</h1>

      <form onSubmit={handleSaveProfile} className="card-surface p-6 space-y-4">
        <div className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
          <User className="h-4 w-4 text-[#0B6E4F]" /> Thông tin cá nhân
        </div>
        <div className="text-xs text-[#526075]">
          Tên đăng nhập: <strong className="font-mono-num text-[#0F172A]">{user.username}</strong>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Tên hiển thị</label>
          <input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} className="input-field" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Telegram Chat ID (tùy chọn nhận thông báo)</label>
          <input value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} placeholder="VD: 123456789" className="input-field font-mono-num" />
        </div>
        {profileMsg && <p className="text-xs font-medium text-[#0B6E4F]">{profileMsg}</p>}
        {profileErr && <p className="text-xs text-[#9B1C1C]">{profileErr}</p>}
        <button type="submit" className="btn-primary px-4 py-2 text-sm cursor-pointer">Lưu thay đổi</button>
      </form>

      <div className="card-surface flex flex-wrap items-center justify-between gap-3 p-6">
        <div className="flex items-center gap-2 text-base font-semibold text-[#0F172A]">
          <Lock className="h-4 w-4 text-[#0B6E4F]" /> Mật khẩu
        </div>
        <a href="/api/hub/account" className="btn-secondary px-4 py-2 text-sm">Đổi mật khẩu</a>
      </div>
    </div>
  );
}
