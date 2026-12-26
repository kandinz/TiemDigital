import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api.ts';
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_LABELS, formatDateTime, formatVnd } from '../../lib/format.ts';

interface AdminTicketSummary {
  id: string;
  ticketCode: string;
  userEmail: string | null;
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
    subject: string;
    description: string;
    resolution_note: string | null;
    bank_inbox_id: string | null;
    delivered_item_id: string | null;
    supplier_claim_status: string;
    supplier_recovered_vnd: number;
  };
  messages: Array<{ id: string; author_role: string; body: string; created_at: number }>;
  attachments: Array<{ id: string; fileName: string; url: string }>;
  deliveredUnit: { id: string; source_type: string; cost_vnd: number; supplier_id: string | null } | null;
  bankInbox: { id: string; amount_vnd: number; source: string; sender_address: string } | null;
}

export function AdminTickets() {
  const [tickets, setTickets] = useState<AdminTicketSummary[]>([]);
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [detail, setDetail] = useState<AdminTicketDetail | null>(null);
  const [action, setAction] = useState('reject');
  const [resolutionNote, setResolutionNote] = useState('');
  const [payloadText, setPayloadText] = useState('');
  const [creditVnd, setCreditVnd] = useState('');
  const [assignKind, setAssignKind] = useState<'order' | 'wallet'>('wallet');
  const [assignTargetId, setAssignTargetId] = useState('');
  const [replyText, setReplyText] = useState('');
  const [claimStatus, setClaimStatus] = useState('none');
  const [recoveredVnd, setRecoveredVnd] = useState('0');
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams();
    if (filterCategory) params.set('category', filterCategory);
    if (filterStatus) params.set('status', filterStatus);
    const qs = params.toString();
    const res = await apiRequest<{ tickets: AdminTicketSummary[] }>(`/api/admin/tickets${qs ? `?${qs}` : ''}`);
    setTickets(res.tickets);
  }, [filterCategory, filterStatus]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openTicket = async (id: string) => {
    const res = await apiRequest<AdminTicketDetail>(`/api/admin/tickets/${id}`);
    setDetail(res);
    setClaimStatus(res.ticket.supplier_claim_status);
    setRecoveredVnd(String(res.ticket.supplier_recovered_vnd ?? 0));
    if (res.ticket.bank_inbox_id) {
      setAction('assign_payment');
      setAssignTargetId(res.ticket.user_id ?? '');
    } else if (res.ticket.delivered_item_id) {
      setAction('replace_from_stock');
    } else {
      setAction('reject');
    }
  };

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setFeedback(null);
    const body: Record<string, unknown> = { action, resolutionNote };
    if (action === 'replace_manual' || action === 'manual_fulfill') {
      body.replacementPayloads = payloadText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    if (action === 'manual_wallet_credit') {
      body.creditVnd = Number(creditVnd);
    }
    if (action === 'assign_payment') {
      body.assignTarget =
        assignKind === 'wallet'
          ? { kind: 'wallet', userId: assignTargetId.trim() }
          : { kind: 'order', orderId: assignTargetId.trim() };
    }
    try {
      await apiRequest(`/api/admin/tickets/${detail.ticket.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setFeedback('Đã xử lý ticket thành công.');
      setResolutionNote('');
      setPayloadText('');
      setCreditVnd('');
      await loadList();
      await openTicket(detail.ticket.id);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Xử lý ticket thất bại');
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !replyText.trim()) return;
    await apiRequest(`/api/tickets/${detail.ticket.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: replyText.trim() }),
    });
    setReplyText('');
    await openTicket(detail.ticket.id);
  };

  const handleUpdateClaim = async () => {
    if (!detail) return;
    await apiRequest(`/api/admin/tickets/${detail.ticket.id}/supplier-claim`, {
      method: 'PATCH',
      body: JSON.stringify({
        supplierClaimStatus: claimStatus,
        supplierRecoveredVnd: Number(recoveredVnd) || 0,
      }),
    });
    setFeedback('Đã cập nhật trạng thái bồi hoàn NCC.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-[#0F172A]">Hàng chờ Ticket &amp; Bảo hành</h1>
        <div className="flex gap-2">
          <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="input-field w-40">
            <option value="">Mọi loại</option>
            <option value="warranty_claim">Bảo hành</option>
            <option value="fulfillment_issue">Giao hàng</option>
            <option value="payment_issue">Thanh toán</option>
            <option value="general_support">Hỗ trợ</option>
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="input-field w-36">
            <option value="">Mọi trạng thái</option>
            <option value="open">Đang mở</option>
            <option value="resolved">Đã giải quyết</option>
            <option value="rejected">Từ chối</option>
          </select>
        </div>
      </div>

      {feedback && <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] px-4 py-2 text-sm text-[#0B6E4F]">{feedback}</div>}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[360px_1fr]">
        <div className="card-surface divide-y divide-[#EFF2F6]">
          {tickets.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#526075]">Chưa có ticket nào.</div>
          ) : tickets.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => void openTicket(t.id)}
              className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                detail?.ticket.id === t.id ? 'bg-[#EAF5F1]/70' : 'hover:bg-[#F7F8FA]'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-[#526075]">
                <span className="font-mono-num font-semibold text-[#0F172A]">{t.ticketCode}</span>
                <span>{TICKET_CATEGORY_LABELS[t.category]} · {TICKET_STATUS_LABELS[t.status]}</span>
              </div>
              <div className="mt-1 text-sm font-medium text-[#0F172A]">{t.subject}</div>
              <div className="mt-0.5 text-xs text-[#64748B]">{t.userEmail ?? 'Chưa gán khách'} · {formatDateTime(t.createdAt)}</div>
            </button>
          ))}
        </div>

        <div className="card-surface p-5 space-y-5 h-fit">
          {!detail ? (
            <p className="text-sm text-[#526075]">Chọn một ticket để xem chi tiết, ảnh bằng chứng và xử lý.</p>
          ) : (
            <>
              <div>
                <div className="font-mono-num text-xs font-semibold text-[#0B6E4F]">{detail.ticket.ticket_code}</div>
                <h2 className="text-base font-bold text-[#0F172A]">{detail.ticket.subject}</h2>
                <p className="mt-2 whitespace-pre-line text-sm text-[#334155]">{detail.ticket.description}</p>
              </div>

              {detail.deliveredUnit && (
                <div className="rounded-lg bg-[#F7F8FA] p-3 text-xs text-[#334155]">
                  Nguồn giao: <strong>{detail.deliveredUnit.source_type}</strong> · Giá vốn: <strong className="font-mono-num">{formatVnd(detail.deliveredUnit.cost_vnd)}</strong>
                </div>
              )}
              {detail.bankInbox && (
                <div className="rounded-lg bg-[#FEF4E6] p-3 text-xs text-[#9A5104]">
                  Biến động ngân hàng: <strong className="font-mono-num">{formatVnd(detail.bankInbox.amount_vnd)}</strong> · {detail.bankInbox.source} · {detail.bankInbox.sender_address}
                </div>
              )}

              {detail.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {detail.attachments.map((att) => (
                    <a key={att.id} href={att.url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-lg border border-[#E4E8EF]">
                      <img src={att.url} alt={att.fileName} className="h-24 w-24 object-cover" />
                    </a>
                  ))}
                </div>
              )}

              <div className="space-y-2 max-h-56 overflow-y-auto border-y border-[#EFF2F6] py-3">
                {detail.messages.map((m) => (
                  <div key={m.id} className="text-xs">
                    <strong className="text-[#0F172A]">{m.author_role}:</strong> {m.body}{' '}
                    <span className="text-[#94A3B8]">({formatDateTime(m.created_at)})</span>
                  </div>
                ))}
              </div>

              <form onSubmit={handleReply} className="flex gap-2">
                <input value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Nhắn phản hồi cho khách..." className="input-field" />
                <button type="submit" className="btn-secondary px-3 py-2 text-xs cursor-pointer">Gửi</button>
              </form>

              {(detail.ticket.status === 'open' || detail.ticket.status === 'in_progress') ? (
                <form onSubmit={handleResolve} className="space-y-3 border-t border-[#EFF2F6] pt-4">
                  <select value={action} onChange={(e) => setAction(e.target.value)} className="input-field">
                    <option value="replace_from_stock">Đổi hàng từ kho riêng</option>
                    <option value="replace_manual">Đổi hàng nhập tay</option>
                    <option value="manual_fulfill">Giao hàng thủ công</option>
                    <option value="assign_payment">Gán biến động ngân hàng</option>
                    <option value="manual_wallet_credit">Cộng ví thủ công (1 lần)</option>
                    <option value="reject">Từ chối</option>
                  </select>
                  {(action === 'replace_manual' || action === 'manual_fulfill') && (
                    <textarea required rows={3} value={payloadText} onChange={(e) => setPayloadText(e.target.value)} placeholder="Mỗi dòng 1 tài khoản/key..." className="input-field font-mono-num text-xs" />
                  )}
                  {action === 'manual_wallet_credit' && (
                    <input required type="number" min={1} value={creditVnd} onChange={(e) => setCreditVnd(e.target.value)} placeholder="Số tiền cộng ví (VNĐ)" className="input-field font-mono-num" />
                  )}
                  {action === 'assign_payment' && (
                    <div className="grid grid-cols-2 gap-2">
                      <select value={assignKind} onChange={(e) => setAssignKind(e.target.value as 'order' | 'wallet')} className="input-field">
                        <option value="wallet">Cộng vào ví user ID</option>
                        <option value="order">Đánh dấu đã trả order ID</option>
                      </select>
                      <input required value={assignTargetId} onChange={(e) => setAssignTargetId(e.target.value)} placeholder="ID đơn hoặc ID user" className="input-field font-mono-num" />
                    </div>
                  )}
                  <textarea required rows={2} value={resolutionNote} onChange={(e) => setResolutionNote(e.target.value)} placeholder="Ghi chú/lý do xử lý..." className="input-field" />
                  <button type="submit" className="btn-primary w-full py-2 text-sm cursor-pointer">Xác nhận xử lý ticket</button>
                </form>
              ) : (
                <div className="rounded-lg bg-[#F7F8FA] p-3 text-sm text-[#334155]">
                  <strong>Đã đóng:</strong> {detail.ticket.resolution_note}
                </div>
              )}

              {detail.ticket.category === 'warranty_claim' && (
                <div className="grid grid-cols-1 gap-2 border-t border-[#EFF2F6] pt-4 sm:grid-cols-3">
                  <select value={claimStatus} onChange={(e) => setClaimStatus(e.target.value)} className="input-field text-xs">
                    <option value="none">Chưa đòi NCC</option>
                    <option value="pending">Đang đòi NCC</option>
                    <option value="recovered">NCC đã bồi hoàn</option>
                    <option value="rejected">NCC từ chối</option>
                  </select>
                  <input type="number" min={0} value={recoveredVnd} onChange={(e) => setRecoveredVnd(e.target.value)} placeholder="Tiền thu lại (VNĐ)" className="input-field font-mono-num text-xs" />
                  <button type="button" onClick={() => void handleUpdateClaim()} className="btn-secondary text-xs cursor-pointer">Lưu bồi hoàn NCC</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
