import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { formatDateTime, formatVnd } from '../../lib/format.ts';

interface InboxEvent {
  id: string;
  source: string;
  senderAddress: string;
  amountVnd: number;
  matchStatus: string;
  bankTimestampMs: number;
  subject: string;
}

export function AdminPayments() {
  const [form, setForm] = useState({
    bankCode: '970428',
    bankName: 'Nam A Bank',
    accountNumber: '',
    accountName: '',
    lastFourDigits: '',
    expectedSenderDomains: 'namabank.com.vn',
    gmailAddress: '',
    appPassword: '',
    imapHost: 'imap.gmail.com',
    imapPort: '993',
    sepayFallbackEnabled: false,
  });
  const [inbox, setInbox] = useState<InboxEvent[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [assignEvent, setAssignEvent] = useState<InboxEvent | null>(null);
  const [targetKind, setTargetKind] = useState<'wallet' | 'order'>('wallet');
  const [targetId, setTargetId] = useState('');
  const [assignNote, setAssignNote] = useState('');

  const load = useCallback(async () => {
    const [cfg, ibx] = await Promise.all([
      apiRequest<{
        publicConfig: {
          bankCode: string;
          bankName: string;
          accountNumber: string;
          accountName: string;
          lastFourDigits: string;
          expectedSenderDomains: string[];
        };
        gmailAddress: string;
        imapHost: string;
        imapPort: number;
        sepayFallbackEnabled: boolean;
      }>('/api/admin/payments/config'),
      apiRequest<{ events: InboxEvent[] }>('/api/admin/payments/inbox'),
    ]);
    setForm({
      bankCode: cfg.publicConfig.bankCode,
      bankName: cfg.publicConfig.bankName,
      accountNumber: cfg.publicConfig.accountNumber,
      accountName: cfg.publicConfig.accountName,
      lastFourDigits: cfg.publicConfig.lastFourDigits,
      expectedSenderDomains: cfg.publicConfig.expectedSenderDomains.join(', '),
      gmailAddress: cfg.gmailAddress,
      appPassword: '',
      imapHost: cfg.imapHost,
      imapPort: String(cfg.imapPort),
      sepayFallbackEnabled: cfg.sepayFallbackEnabled,
    });
    setInbox(ibx.events);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);
    await apiRequest('/api/admin/payments/config', {
      method: 'PUT',
      body: JSON.stringify({
        ...form,
        imapPort: Number(form.imapPort),
        expectedSenderDomains: form.expectedSenderDomains.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    setStatusMsg('Đã lưu cấu hình thanh toán Nam A Bank & Gmail (mã hóa AES-256-GCM).');
    await load();
  };

  const handleTestGmail = async () => {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ ok: boolean; detail: string }>('/api/admin/payments/test-gmail', {
        method: 'POST',
        body: JSON.stringify({
          gmailAddress: form.gmailAddress || undefined,
          appPassword: form.appPassword || undefined,
          imapHost: form.imapHost,
          imapPort: Number(form.imapPort),
        }),
      });
      if (res.ok) setStatusMsg(`Kết nối Gmail OK: ${res.detail}`);
      else setErrorMsg(`Kết nối thất bại: ${res.detail}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi kiểm tra Gmail');
    }
  };

  const handlePollNow = async () => {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ fetched: number }>('/api/admin/payments/poll-now', { method: 'POST' });
      setStatusMsg(`Đã quét hộp thư Gmail: đọc ${res.fetched} email biến động số dư.`);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Quét mail thất bại');
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignEvent) return;
    await apiRequest(`/api/admin/payments/inbox/${assignEvent.id}/assign`, {
      method: 'POST',
      body: JSON.stringify({ targetKind, targetId: targetId.trim(), note: assignNote.trim() }),
    });
    setAssignEvent(null);
    setTargetId('');
    setAssignNote('');
    setStatusMsg('Đã gán thủ công khoản tiền thành công.');
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Thanh toán Nam A Bank &amp; Gmail</h1>
        <button type="button" onClick={() => void handlePollNow()} className="btn-secondary px-3.5 py-2 text-sm cursor-pointer">
          Quét mail ngay
        </button>
      </div>

      {statusMsg && <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">{statusMsg}</div>}
      {errorMsg && <div className="rounded-lg border border-[#F7C3C3] bg-[#FDEEEE] px-4 py-2 text-sm text-[#9B1C1C]">{errorMsg}</div>}

      <form onSubmit={handleSave} className="card-surface p-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <input required value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} placeholder="Số tài khoản Nam A Bank riêng" className="input-field font-mono-num" />
        <input required value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} placeholder="Tên chủ tài khoản (IN HOA)" className="input-field" />
        <input required maxLength={4} minLength={4} value={form.lastFourDigits} onChange={(e) => setForm({ ...form, lastFourDigits: e.target.value })} placeholder="4 số cuối TK" className="input-field font-mono-num" />
        <input required value={form.expectedSenderDomains} onChange={(e) => setForm({ ...form, expectedSenderDomains: e.target.value })} placeholder="Domain email ngân hàng" className="input-field" />
        <input type="email" value={form.gmailAddress} onChange={(e) => setForm({ ...form, gmailAddress: e.target.value })} placeholder="Gmail nhận biến động số dư" className="input-field" />
        <input type="password" value={form.appPassword} onChange={(e) => setForm({ ...form, appPassword: e.target.value })} placeholder="Mật khẩu ứng dụng Gmail (để trống nếu giữ nguyên)" className="input-field" />
        <label className="sm:col-span-2 flex items-center gap-2 text-sm text-[#334155]">
          <input type="checkbox" checked={form.sepayFallbackEnabled} onChange={(e) => setForm({ ...form, sepayFallbackEnabled: e.target.checked })} />
          Bật SePay làm kênh nhận tiền dự phòng
        </label>
        <div className="sm:col-span-2 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => void handleTestGmail()} className="btn-secondary px-4 py-2 text-sm cursor-pointer">
            Kiểm tra đăng nhập Gmail
          </button>
          <button type="submit" className="btn-primary px-5 py-2 text-sm cursor-pointer">Lưu cấu hình</button>
        </div>
      </form>

      <div className="card-surface overflow-x-auto">
        <div className="border-b border-[#E4E8EF] px-4 py-3 text-sm font-semibold">Lịch sử bank_inbox</div>
        <table className="w-full text-left text-sm">
          <thead className="bg-[#F7F8FA] text-xs uppercase text-[#526075]">
            <tr>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3">Nguồn</th>
              <th className="px-4 py-3 text-right">Số tiền</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFF2F6]">
            {inbox.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-[#526075]">Chưa có giao dịch ngân hàng nào.</td></tr>
            ) : inbox.map((ev) => (
              <tr key={ev.id}>
                <td className="px-4 py-3 text-xs text-[#526075]">{formatDateTime(ev.bankTimestampMs)}</td>
                <td className="px-4 py-3 text-xs">{ev.source} · {ev.senderAddress}</td>
                <td className="px-4 py-3 text-right font-mono-num font-semibold">{formatVnd(ev.amountVnd)}</td>
                <td className="px-4 py-3 text-xs">{ev.matchStatus}</td>
                <td className="px-4 py-3 text-right">
                  {(ev.matchStatus === 'unmatched' || ev.matchStatus === 'late_matched_ticket') && (
                    <button type="button" onClick={() => setAssignEvent(ev)} className="text-xs font-semibold text-[#0B6E4F] hover:underline cursor-pointer">
                      Gán thủ công
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {assignEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4">
          <form onSubmit={handleAssign} className="card-surface w-full max-w-md p-6 space-y-3">
            <h3 className="text-base font-bold">Gán khoản {formatVnd(assignEvent.amountVnd)}</h3>
            <select value={targetKind} onChange={(e) => setTargetKind(e.target.value as 'wallet' | 'order')} className="input-field">
              <option value="wallet">Cộng vào ví User ID</option>
              <option value="order">Đánh dấu đã trả Order ID</option>
            </select>
            <input required value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="ID user hoặc ID đơn hàng" className="input-field font-mono-num" />
            <input required minLength={2} value={assignNote} onChange={(e) => setAssignNote(e.target.value)} placeholder="Lý do đối soát" className="input-field" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAssignEvent(null)} className="btn-secondary px-4 py-2 text-sm cursor-pointer">Hủy</button>
              <button type="submit" className="btn-primary px-4 py-2 text-sm cursor-pointer">Xác nhận gán</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
