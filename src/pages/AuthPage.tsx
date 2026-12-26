import React, { useState } from 'react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

export function AuthPage() {
  const { refreshMe } = useAuth();
  const { navigate } = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const isEmail = identifier.includes('@');
        const endpoint = isEmail ? '/api/auth/sign-in/email' : '/api/auth/sign-in/username';
        const body = isEmail
          ? { email: identifier.trim(), password }
          : { username: identifier.trim(), password };
        await apiRequest(endpoint, { method: 'POST', body: JSON.stringify(body) });
      } else {
        await apiRequest('/api/auth/sign-up/email', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            username: username.trim(),
            password,
          }),
        });
      }
      await refreshMe();
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xác thực thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="card-surface p-6 space-y-5">
        <div className="grid grid-cols-2 rounded-lg bg-[#EFF2F6] p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`rounded-md py-2 cursor-pointer ${mode === 'login' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#526075]'}`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`rounded-md py-2 cursor-pointer ${mode === 'register' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#526075]'}`}
          >
            Đăng ký
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'login' ? (
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Email hoặc tên đăng nhập</label>
              <input required value={identifier} onChange={(e) => setIdentifier(e.target.value)} className="input-field" />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Họ tên hiển thị</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="input-field" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Tên đăng nhập (username)</label>
                <input required minLength={3} value={username} onChange={(e) => setUsername(e.target.value)} className="input-field" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Email</label>
                <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="input-field" />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <label className="text-sm font-medium">Mật khẩu (tối thiểu 8 ký tự)</label>
            <input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="input-field" />
          </div>

          {error && (
            <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-3 py-2 text-xs text-[#9B1C1C]">
              {error}
            </div>
          )}

          <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5 text-sm cursor-pointer">
            {submitting ? 'Đang xử lý...' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
          </button>
        </form>
      </div>
    </div>
  );
}
