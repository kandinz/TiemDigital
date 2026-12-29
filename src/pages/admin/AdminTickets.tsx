import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LifeBuoy, Send } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import {
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_PRIORITY_STYLES,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_STYLES,
  formatDateTime,
  formatVnd,
} from '../../lib/format.ts';
import { showError, showToast } from '../../lib/toast.ts';
import { useAdminContext } from './AdminLayout.tsx';
import { ADMIN_CARD_CLASS, ListSearchInput, PageHeader } from './adminParts.tsx';

interface AdminTicketSummary {
  id: string;
  ticketCode: string;
  userUsername: string | null;
  category: string;
  status: string;
  priority: string;
  subject: string;
  orderCode: string | null;
  createdAt: number;
}

interface AdminTicketDetail {
  ticket: {
    id: string;
    ticket_code: string;
    user_id: string | null;
    category: string;
    status: string;
    priority: string;
    subject: string;
    description: string;
    resolution_note: string | null;
    delivered_item_id: string | null;
    supplier_claim_status: string;
    supplier_recovered_vnd: number;
  };
  messages: Array<{ id: string; author_role: string; body: string; created_at: number }>;
  attachments: Array<{ id: string; fileName: string; url: string }>;
  deliveredUnit: { id: string; source_type: string; cost_vnd: number; supplier_id: string | null } | null;
}

/** Hàng chờ xử lý ticket & bảo hành dạng chia đôi danh sách / chi tiết, giữ nguyên cơ chế Hub. */
export function AdminTickets() {
  const { refreshBadges } = useAdminContext();
  const [tickets, setTickets] = useState<AdminTicketSummary[]>([]);
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<AdminTicketDetail | null>(null);
  const [action, setAction] = useState('reject');
  const [resolutionNote, setResolutionNote] = useState('');
  const [payloadText, setPayloadText] = useState('');
  const [creditVnd, setCreditVnd] = useState('');
  const [replyText, setReplyText] = useState('');
  const [claimStatus, setClaimStatus] = useState('none');
  const [recoveredVnd, setRecoveredVnd] = useState('0');

  const loadList = useCallback(async () => {
    const params = new URLSearchParams();
    if (filterCategory) params.set('category', filterCategory);
    if (filterStatus) params.set('status', filterStatus);
    const qs = params.toString();
    const res = await apiRequest<{ tickets: AdminTicketSummary[] }>(
      `/api/admin/tickets${qs ? `?${qs}` : ''}`,
    );
    setTickets(res.tickets);
  }, [filterCategory, filterStatus]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) =>
      `${t.ticketCode} ${t.subject} ${t.userUsername ?? ''} ${t.orderCode ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [tickets, search]);

  const openTicket = async (id: string) => {
    try {
      const res = await apiRequest<AdminTicketDetail>(`/api/admin/tickets/${id}`);
      setDetail(res);
      setClaimStatus(res.ticket.supplier_claim_status);
      setRecoveredVnd(String(res.ticket.supplier_recovered_vnd ?? 0));
      setAction(res.ticket.delivered_item_id ? 'replace_from_stock' : 'reject');
    } catch (err) {
      showError(err);
    }
  };

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const body: Record<string, unknown> = { action, resolutionNote };
    if (action === 'replace_manual' || action === 'manual_fulfill') {
      body.replacementPayloads = payloadText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (action === 'manual_wallet_credit') {
      body.creditVnd = Number(creditVnd);
    }
    try {
      await apiRequest(`/api/admin/tickets/${detail.ticket.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      showToast('Đã xử lý ticket thành công.');
      setResolutionNote('');
      setPayloadText('');
      setCreditVnd('');
      await loadList();
      await openTicket(detail.ticket.id);
      await refreshBadges();
    } catch (err) {
      showError(err, 'Xử lý ticket thất bại');
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !replyText.trim()) return;
    try {
      await apiRequest(`/api/tickets/${detail.ticket.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: replyText.trim() }),
      });
      setReplyText('');
      await openTicket(detail.ticket.id);
    } catch (err) {
      showError(err);
    }
  };

  const handleUpdateClaim = async () => {
    if (!detail) return;
    try {
      await apiRequest(`/api/admin/tickets/${detail.ticket.id}/supplier-claim`, {
        method: 'PATCH',
        body: JSON.stringify({
          supplierClaimStatus: claimStatus,
          supplierRecoveredVnd: Number(recoveredVnd) || 0,
        }),
      });
      showToast('Đã cập nhật trạng thái bồi hoàn NCC.');
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <PageHeader
        title="Hàng chờ Ticket & Bảo hành"
        description="Xử lý yêu cầu bảo hành, sự cố giao hàng, đổi từ kho riêng hoặc cộng ví thủ công."
      />

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput value={search} onChange={setSearch} placeholder="Tìm mã ticket, tiêu đề, khách..." />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="input-field w-full sm:w-44"
        >
          <option value="">Mọi loại</option>
          <option value="warranty_claim">Bảo hành</option>
          <option value="fulfillment_issue">Giao hàng</option>
          <option value="payment_issue">Thanh toán</option>
          <option value="general_support">Hỗ trợ</option>
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="input-field w-full sm:w-40"
        >
          <option value="">Mọi trạng thái</option>
          <option value="open">Đang mở</option>
          <option value="in_progress">Đang xử lý</option>
          <option value="resolved">Đã giải quyết</option>
          <option value="rejected">Từ chối</option>
        </select>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-[380px_1fr]">
        <div className={`${ADMIN_CARD_CLASS} max-h-[70dvh] divide-y divide-zinc-200/70 overflow-y-auto scrollbar-thin dark:divide-zinc-800/80`}>
          {filteredTickets.length === 0 ? (
            <div className="space-y-2 p-10 text-center text-sm text-zinc-500">
              <LifeBuoy className="mx-auto h-7 w-7 text-zinc-400" />
              <p>Chưa có ticket nào khớp bộ lọc.</p>
            </div>
          ) : (
            filteredTickets.map((t) => {
              const selected = detail?.ticket.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void openTicket(t.id)}
                  className={`w-full cursor-pointer px-4 py-3.5 text-left transition-colors ${
                    selected
                      ? 'bg-cyan-500/10 dark:bg-cyan-400/10'
                      : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono-num font-semibold text-zinc-950 dark:text-zinc-100">
                      {t.ticketCode}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        TICKET_PRIORITY_STYLES[t.priority] ?? ''
                      }`}
                    >
                      {TICKET_PRIORITY_LABELS[t.priority] ?? t.priority}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {t.subject}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-zinc-500">
                    <span>
                      {t.userUsername ?? 'Chưa gán khách'} · {TICKET_CATEGORY_LABELS[t.category]}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] ${
                        TICKET_STATUS_STYLES[t.status] ?? ''
                      }`}
                    >
                      {TICKET_STATUS_LABELS[t.status]}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">{formatDateTime(t.createdAt)}</div>
                </button>
              );
            })
          )}
        </div>

        <div className={`${ADMIN_CARD_CLASS} h-fit space-y-5 p-5`}>
          {!detail ? (
            <div className="py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Chọn một ticket bên trái để xem chi tiết, ảnh bằng chứng và xử lý.
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-num text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                    {detail.ticket.ticket_code}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      TICKET_STATUS_STYLES[detail.ticket.status] ?? ''
                    }`}
                  >
                    {TICKET_CATEGORY_LABELS[detail.ticket.category]} ·{' '}
                    {TICKET_STATUS_LABELS[detail.ticket.status]}
                  </span>
                </div>
                <h2 className="text-base font-bold text-zinc-950 dark:text-zinc-100">
                  {detail.ticket.subject}
                </h2>
                <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {detail.ticket.description}
                </p>
              </div>

              {detail.deliveredUnit && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300">
                  Nguồn giao: <strong>{detail.deliveredUnit.source_type}</strong> · Giá vốn:{' '}
                  <strong className="font-mono-num">{formatVnd(detail.deliveredUnit.cost_vnd)}</strong>
                </div>
              )}

              {detail.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {detail.attachments.map((att) => (
                    <a
                      key={att.id}
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-700"
                    >
                      <img src={att.url} alt={att.fileName} className="h-24 w-24 object-cover" />
                    </a>
                  ))}
                </div>
              )}

              <div className="scrollbar-thin max-h-60 space-y-2.5 overflow-y-auto border-y border-zinc-200 py-3 dark:border-zinc-800">
                {detail.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 text-xs ${
                      m.author_role === 'admin'
                        ? 'bg-cyan-500/10 text-zinc-900 dark:bg-cyan-400/10 dark:text-zinc-100'
                        : m.author_role === 'system'
                          ? 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800/70 dark:text-zinc-400'
                          : 'border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950/50'
                    }`}
                  >
                    <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                      <strong className="text-zinc-800 dark:text-zinc-200">{m.author_role}</strong>
                      <span>{formatDateTime(m.created_at)}</span>
                    </div>
                    <div className="whitespace-pre-line">{m.body}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleReply} className="flex gap-2">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Nhắn phản hồi cho khách..."
                  className="input-field"
                />
                <button
                  type="submit"
                  className="btn-secondary inline-flex shrink-0 cursor-pointer items-center gap-1.5 px-3.5 py-2 text-xs"
                >
                  <Send className="h-3.5 w-3.5" /> Gửi
                </button>
              </form>

              {detail.ticket.status === 'open' || detail.ticket.status === 'in_progress' ? (
                <form
                  onSubmit={handleResolve}
                  className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800"
                >
                  <select
                    value={action}
                    onChange={(e) => setAction(e.target.value)}
                    className="input-field"
                  >
                    <option value="replace_from_stock">Đổi hàng từ kho riêng</option>
                    <option value="replace_manual">Đổi hàng nhập tay</option>
                    <option value="manual_fulfill">Giao hàng thủ công</option>
                    <option value="manual_wallet_credit">Cộng ví thủ công (1 lần)</option>
                    <option value="reject">Từ chối</option>
                  </select>
                  {(action === 'replace_manual' || action === 'manual_fulfill') && (
                    <textarea
                      required
                      rows={3}
                      value={payloadText}
                      onChange={(e) => setPayloadText(e.target.value)}
                      placeholder="Mỗi dòng 1 tài khoản/key..."
                      className="input-field font-mono-num text-xs"
                    />
                  )}
                  {action === 'manual_wallet_credit' && (
                    <input
                      required
                      type="number"
                      min={1}
                      value={creditVnd}
                      onChange={(e) => setCreditVnd(e.target.value)}
                      placeholder="Số tiền cộng ví (VNĐ)"
                      className="input-field font-mono-num"
                    />
                  )}
                  <textarea
                    required
                    rows={2}
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Ghi chú/lý do xử lý..."
                    className="input-field"
                  />
                  <button type="submit" className="btn-primary w-full cursor-pointer py-2.5 text-sm">
                    Xác nhận xử lý ticket
                  </button>
                </form>
              ) : (
                <div className="rounded-xl bg-zinc-50 p-3.5 text-sm text-zinc-700 dark:bg-zinc-950/60 dark:text-zinc-300">
                  <strong>Đã đóng:</strong> {detail.ticket.resolution_note}
                </div>
              )}

              {detail.ticket.category === 'warranty_claim' && (
                <div className="grid grid-cols-1 gap-2 border-t border-zinc-200 pt-4 sm:grid-cols-3 dark:border-zinc-800">
                  <select
                    value={claimStatus}
                    onChange={(e) => setClaimStatus(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="none">Chưa đòi NCC</option>
                    <option value="pending">Đang đòi NCC</option>
                    <option value="recovered">NCC đã bồi hoàn</option>
                    <option value="rejected">NCC từ chối</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={recoveredVnd}
                    onChange={(e) => setRecoveredVnd(e.target.value)}
                    placeholder="Tiền thu lại (VNĐ)"
                    className="input-field font-mono-num text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleUpdateClaim()}
                    className="btn-secondary cursor-pointer px-3 py-2 text-xs"
                  >
                    Lưu bồi hoàn NCC
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
