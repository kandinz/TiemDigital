import React, { useEffect, useState } from 'react';
import { BellRing, Bot, RefreshCw, Save, Send, Unplug } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { ADMIN_CARD_CLASS, LoadError, Loading, PageHeader, ROW_BUTTON_CLASS, Switch } from './adminParts.tsx';

interface SystemSettingsPayload {
  defaultMarginPct: number;
  usdVndRate: number;
  idrVndRate: number;
  minTopupVnd: number;
  maxTopupVnd: number;
  supportZaloUrl: string;
  supportTelegramUrl: string;
  supportMessengerUrl: string;
  telegramAlertsEnabled: boolean;
  telegramShopEnabled: boolean;
  telegramBroadcastEnabled: boolean;
  telegramBroadcastChannelId: string;
  telegramChatId: string;
  telegramHasBotToken: boolean;
  telegramBotUsername: string;
  telegramTokenSource: 'db' | 'env' | 'none';
  telegramSubscriberCount: number;
  telegramLinkedCount: number;
}

interface DetectedChat {
  id: string;
  type: string;
  title: string;
}

/** Trang cài đặt hệ thống: tỷ giá quy đổi NCC, biên lãi, hạn mức nạp ví, kênh hỗ trợ và bot Telegram cảnh báo. */
export function AdminSettings() {
  const [form, setForm] = useState<SystemSettingsPayload | null>(null);
  const [telegramBotTokenInput, setTelegramBotTokenInput] = useState('');
  const [clearTelegramToken, setClearTelegramToken] = useState(false);
  const [detectedChats, setDetectedChats] = useState<DetectedChat[]>([]);
  const [detectingChats, setDetectingChats] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyServerSettings = (settings: SystemSettingsPayload) => {
    setForm({
      ...settings,
      supportZaloUrl: settings.supportZaloUrl ?? '',
      supportTelegramUrl: settings.supportTelegramUrl ?? '',
      supportMessengerUrl: settings.supportMessengerUrl ?? '',
      telegramAlertsEnabled: settings.telegramAlertsEnabled !== false,
      telegramShopEnabled: settings.telegramShopEnabled !== false,
      telegramBroadcastEnabled: settings.telegramBroadcastEnabled !== false,
      telegramBroadcastChannelId: settings.telegramBroadcastChannelId ?? '',
      telegramChatId: settings.telegramChatId ?? '',
      telegramHasBotToken: Boolean(settings.telegramHasBotToken),
      telegramBotUsername: settings.telegramBotUsername ?? '',
      telegramTokenSource: settings.telegramTokenSource ?? 'none',
      telegramSubscriberCount: Number(settings.telegramSubscriberCount ?? 0),
      telegramLinkedCount: Number(settings.telegramLinkedCount ?? 0),
    });
  };

  const load = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ settings: SystemSettingsPayload }>('/api/admin/settings');
      applyServerSettings(res.settings);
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
        body: JSON.stringify({
          defaultMarginPct: form.defaultMarginPct,
          usdVndRate: form.usdVndRate,
          idrVndRate: form.idrVndRate,
          minTopupVnd: form.minTopupVnd,
          maxTopupVnd: form.maxTopupVnd,
          supportZaloUrl: form.supportZaloUrl,
          supportTelegramUrl: form.supportTelegramUrl,
          supportMessengerUrl: form.supportMessengerUrl,
          telegramAlertsEnabled: form.telegramAlertsEnabled,
          telegramShopEnabled: form.telegramShopEnabled,
          telegramBroadcastEnabled: form.telegramBroadcastEnabled,
          telegramBroadcastChannelId: form.telegramBroadcastChannelId,
          telegramChatId: form.telegramChatId,
          ...(telegramBotTokenInput.trim() ? { telegramBotToken: telegramBotTokenInput.trim() } : {}),
          ...(clearTelegramToken ? { clearTelegramBotToken: true } : {}),
        }),
      });
      if (res?.settings) {
        applyServerSettings(res.settings);
      }
      setTelegramBotTokenInput('');
      setClearTelegramToken(false);
      showToast('Đã lưu cấu hình hệ thống.');
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleDetectChats = async () => {
    setDetectingChats(true);
    try {
      const res = await apiRequest<{ ok: boolean; botUsername: string; chats: DetectedChat[] }>(
        '/api/admin/settings/telegram/detect-chat',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(telegramBotTokenInput.trim() ? { botToken: telegramBotTokenInput.trim() } : {}),
          }),
        },
      );
      setDetectedChats(res.chats);
      if (res.botUsername && form) {
        setForm({ ...form, telegramBotUsername: res.botUsername });
      }
      if (res.chats.length === 0) {
        showToast('Chưa thấy tin nhắn nào gửi tới bot. Hãy mở bot và bấm /start rồi thử lại.', 'info');
      } else {
        showToast(`Tìm thấy ${res.chats.length} cuộc trò chuyện. Bấm để chọn Chat ID.`, 'info');
      }
    } catch (err) {
      showError(err);
    } finally {
      setDetectingChats(false);
    }
  };

  const handleTestTelegram = async () => {
    if (!form) return;
    setTestingTelegram(true);
    try {
      const res = await apiRequest<{ ok: boolean; botUsername: string }>(
        '/api/admin/settings/telegram/test',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(telegramBotTokenInput.trim() ? { botToken: telegramBotTokenInput.trim() } : {}),
            ...(form.telegramChatId.trim() ? { chatId: form.telegramChatId.trim() } : {}),
          }),
        },
      );
      if (res.botUsername) {
        setForm((prev) => (prev ? { ...prev, telegramBotUsername: res.botUsername } : prev));
      }
      showToast('Đã gửi tin kiểm tra thành công tới Telegram!');
    } catch (err) {
      showError(err);
    } finally {
      setTestingTelegram(false);
    }
  };

  const effectiveConnected =
    Boolean(form) && !clearTelegramToken && form!.telegramHasBotToken && Boolean(form!.telegramChatId.trim());

  return (
    <>
      <PageHeader
        title="Cài đặt hệ thống"
        description="Quản lý tỷ giá quy đổi nhà cung cấp, biên lợi nhuận mặc định, hạn mức nạp ví, kênh hỗ trợ và bot Telegram cảnh báo."
      />

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {!form && !error && <Loading />}

      {form && (
        <form onSubmit={handleSave} className="mt-5 max-w-3xl space-y-5">
          <section className={`${ADMIN_CARD_CLASS} space-y-4 p-5 sm:p-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300">
                  <Bot className="h-5 w-5" />
                </span>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                      Bot Telegram cảnh báo quản trị
                    </h2>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        !form.telegramAlertsEnabled
                          ? 'border-zinc-300 bg-zinc-100 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                          : effectiveConnected
                            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300'
                            : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/15 dark:text-amber-300'
                      }`}
                    >
                      {!form.telegramAlertsEnabled
                        ? 'Đang tắt'
                        : effectiveConnected
                          ? form.telegramBotUsername
                            ? `Đã kết nối (@${form.telegramBotUsername})`
                            : 'Đã kết nối'
                          : 'Chưa cấu hình'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Token được mã hóa AES-256-GCM trước khi lưu vào D1 và không bao giờ hiển thị lại.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                <span>Bật cảnh báo</span>
                <Switch
                  checked={form.telegramAlertsEnabled}
                  label="Bật/tắt cảnh báo Telegram"
                  onChange={() =>
                    setForm({ ...form, telegramAlertsEnabled: !form.telegramAlertsEnabled })
                  }
                />
              </div>
            </div>

            <ol className="space-y-1 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.05] px-4 py-3 text-xs leading-relaxed text-zinc-700 dark:border-cyan-400/20 dark:bg-cyan-400/[0.06] dark:text-zinc-300">
              <li>1. Mở <strong>@BotFather</strong> trên Telegram → gửi <code>/newbot</code> để tạo bot và lấy Bot Token.</li>
              <li>2. Mở bot vừa tạo (hoặc thêm bot vào nhóm admin) và nhắn <code>/start</code>.</li>
              <li>3. Dán Bot Token bên dưới → bấm <strong>Lấy Chat ID tự động</strong> → bấm <strong>Gửi tin kiểm tra</strong> rồi nhấn <strong>Lưu cài đặt</strong>.</li>
            </ol>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">
                  Bot Token{' '}
                  {form.telegramHasBotToken && !clearTelegramToken && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      (đã lưu {form.telegramTokenSource === 'env' ? 'từ biến môi trường' : 'mã hóa'})
                    </span>
                  )}
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    autoComplete="off"
                    value={telegramBotTokenInput}
                    onChange={(e) => {
                      setTelegramBotTokenInput(e.target.value);
                      if (e.target.value.trim()) setClearTelegramToken(false);
                    }}
                    placeholder={
                      form.telegramHasBotToken && !clearTelegramToken
                        ? 'Để trống để giữ nguyên token đã lưu'
                        : '123456789:ABCdefGHIjklMNOpqr...'
                    }
                    className="input-field font-mono-num flex-1"
                  />
                  {form.telegramHasBotToken && form.telegramTokenSource === 'db' && !clearTelegramToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearTelegramToken(true);
                        setTelegramBotTokenInput('');
                      }}
                      title="Ngắt kết nối và xóa token đã lưu"
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-500/10"
                    >
                      <Unplug className="h-3.5 w-3.5" /> Ngắt
                    </button>
                  )}
                </div>
                {clearTelegramToken && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Token đã lưu sẽ bị xóa khi bạn nhấn Lưu cài đặt.{' '}
                    <button
                      type="button"
                      onClick={() => setClearTelegramToken(false)}
                      className="cursor-pointer font-semibold underline"
                    >
                      Hoàn tác
                    </button>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-500">Admin Chat ID / Group ID</label>
                <input
                  type="text"
                  value={form.telegramChatId}
                  onChange={(e) => setForm({ ...form, telegramChatId: e.target.value })}
                  placeholder="VD: 123456789 hoặc -1001234567890"
                  className="input-field font-mono-num"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={detectingChats}
                onClick={() => void handleDetectChats()}
                className={ROW_BUTTON_CLASS}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${detectingChats ? 'animate-spin' : ''}`} />
                {detectingChats ? 'Đang dò...' : 'Lấy Chat ID tự động'}
              </button>
              <button
                type="button"
                disabled={testingTelegram}
                onClick={() => void handleTestTelegram()}
                className={ROW_BUTTON_CLASS}
              >
                <Send className="h-3.5 w-3.5" />
                {testingTelegram ? 'Đang gửi...' : 'Gửi tin kiểm tra'}
              </button>
            </div>

            {detectedChats.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Cuộc trò chuyện phát hiện được (bấm để chọn):
                </div>
                <div className="flex flex-wrap gap-2">
                  {detectedChats.map((chat) => (
                    <button
                      key={chat.id}
                      type="button"
                      onClick={() => setForm({ ...form, telegramChatId: chat.id })}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                        form.telegramChatId === chat.id
                          ? 'border-cyan-500 bg-cyan-500/10 font-semibold text-cyan-700 dark:border-cyan-400 dark:text-cyan-300'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:border-cyan-500/50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
                      }`}
                    >
                      <span>{chat.title}</span>
                      <span className="font-mono-num text-[11px] text-zinc-500">({chat.id})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-zinc-200/80 bg-zinc-50/60 p-3.5 sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Cửa hàng &amp; mua hàng Telegram
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Cho phép khách duyệt SP, liên kết ví và thanh toán VietQR ngay trên bot
                  </div>
                </div>
                <Switch
                  checked={form.telegramShopEnabled}
                  label="Bật/tắt cửa hàng Telegram"
                  onChange={() =>
                    setForm({ ...form, telegramShopEnabled: !form.telegramShopEnabled })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Tự động báo SP mới &amp; tồn kho
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Gửi thông báo tới người theo dõi bot và kênh công khai (nếu có)
                  </div>
                </div>
                <Switch
                  checked={form.telegramBroadcastEnabled}
                  label="Bật/tắt thông báo SP mới và tồn kho"
                  onChange={() =>
                    setForm({ ...form, telegramBroadcastEnabled: !form.telegramBroadcastEnabled })
                  }
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label className="text-xs font-medium text-zinc-500">
                  Channel / Nhóm thông báo công khai (tùy chọn)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={form.telegramBroadcastChannelId}
                    onChange={(e) =>
                      setForm({ ...form, telegramBroadcastChannelId: e.target.value })
                    }
                    placeholder="VD: @tiemdigital_channel hoặc -1001234567890"
                    className="input-field font-mono-num flex-1"
                  />
                  {effectiveConnected && (
                    <span className="shrink-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                      {form.telegramSubscriberCount} theo dõi · {form.telegramLinkedCount} đã liên kết
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 border-t border-zinc-200/80 pt-3 text-[11px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
              <BellRing className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <span>
                Tự động cảnh báo quản trị khi có ticket, hết kho, đơn giao tay, biến động giá, lệch đối soát ví hoặc lỗi máy chủ (500). Đồng thời khách hàng có thể mở bot để xem danh mục, liên kết tài khoản Web, mua hàng thanh toán giống hệt Web và nhận thông báo ngay khi có sản phẩm mới hoặc thêm tồn kho.
              </span>
            </div>
          </section>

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
