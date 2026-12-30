import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { ADMIN_CARD_CLASS, LoadError, Loading, PageHeader } from './adminParts.tsx';

interface SystemSettingsPayload {
  defaultMarginPct: number;
  usdVndRate: number;
  idrVndRate: number;
  minTopupVnd: number;
  maxTopupVnd: number;
  supportZaloUrl: string;
  supportTelegramUrl: string;
  supportMessengerUrl: string;
}

/** Trang cài đặt hệ thống: tỷ giá quy đổi NCC (USD/IDR -> VNĐ), biên lãi mặc định, hạn mức nạp ví và kênh hỗ trợ. */
export function AdminSettings() {
  const [form, setForm] = useState<SystemSettingsPayload | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ settings: SystemSettingsPayload }>('/api/admin/settings');
      setForm({
        ...res.settings,
        supportZaloUrl: res.settings.supportZaloUrl ?? '',
        supportTelegramUrl: res.settings.supportTelegramUrl ?? '',
        supportMessengerUrl: res.settings.supportMessengerUrl ?? '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được cấu hình hệ thống');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ settings: SystemSettingsPayload }>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      if (res?.settings) {
        setForm(res.settings);
      }
      showToast('Đã lưu cấu hình hệ thống.');
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Cài đặt hệ thống"
        description="Quản lý tỷ giá quy đổi nhà cung cấp, biên lợi nhuận mặc định, hạn mức nạp ví và kênh hỗ trợ."
      />

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {!form && !error && <Loading />}

      {form && (
        <form onSubmit={handleSave} className="mt-5 max-w-2xl space-y-5">
          <section className={`${ADMIN_CARD_CLASS} space-y-4 p-5 sm:p-6`}>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Định giá &amp; Tỷ giá quy đổi NCC
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Biên lãi mặc định (%)</label>
                <input
                  required
                  type="number"
                  step="0.1"
                  min={0}
                  max={500}
                  value={form.defaultMarginPct}
                  onChange={(e) =>
                    setForm({ ...form, defaultMarginPct: Number(e.target.value) || 0 })
                  }
                  className="input-field font-mono-num"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Tỷ giá USD / VNĐ</label>
                <input
                  required
                  type="number"
                  min={1000}
                  max={100000}
                  value={form.usdVndRate}
                  onChange={(e) => setForm({ ...form, usdVndRate: Number(e.target.value) || 0 })}
                  className="input-field font-mono-num"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Tỷ giá IDR / VNĐ</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min={0.1}
                  max={100}
                  value={form.idrVndRate}
                  onChange={(e) => setForm({ ...form, idrVndRate: Number(e.target.value) || 0 })}
                  className="input-field font-mono-num"
                />
              </div>
            </div>
          </section>

          <section className={`${ADMIN_CARD_CLASS} space-y-4 p-5 sm:p-6`}>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Hạn mức nạp ví nội bộ
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Nạp tối thiểu (VNĐ)</label>
                <input
                  required
                  type="number"
                  min={1000}
                  max={10000000}
                  value={form.minTopupVnd}
                  onChange={(e) => setForm({ ...form, minTopupVnd: Number(e.target.value) || 0 })}
                  className="input-field font-mono-num"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Nạp tối đa (VNĐ)</label>
                <input
                  required
                  type="number"
                  min={1000}
                  max={100000000}
                  value={form.maxTopupVnd}
                  onChange={(e) => setForm({ ...form, maxTopupVnd: Number(e.target.value) || 0 })}
                  className="input-field font-mono-num"
                />
              </div>
            </div>
          </section>

          <section className={`${ADMIN_CARD_CLASS} space-y-4 p-5 sm:p-6`}>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                Kênh hỗ trợ khách hàng
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Các đường dẫn hiển thị trong nút hỗ trợ nổi ở góc dưới phải cửa hàng. Kênh để trống sẽ tự ẩn; mục Ticket luôn sẵn có.
              </p>
            </div>
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Đường dẫn Zalo</label>
                <input
                  type="url"
                  value={form.supportZaloUrl}
                  onChange={(e) => setForm({ ...form, supportZaloUrl: e.target.value })}
                  placeholder="https://zalo.me/0901234567"
                  className="input-field"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Telegram</label>
                <input
                  type="text"
                  value={form.supportTelegramUrl}
                  onChange={(e) => setForm({ ...form, supportTelegramUrl: e.target.value })}
                  placeholder="https://t.me/tiemdigital hoặc @tiemdigital"
                  className="input-field"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Đường dẫn Messenger</label>
                <input
                  type="url"
                  value={form.supportMessengerUrl}
                  onChange={(e) => setForm({ ...form, supportMessengerUrl: e.target.value })}
                  placeholder="https://m.me/tiemdigital"
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-5 py-2.5 text-sm"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
