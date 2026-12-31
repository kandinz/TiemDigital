import React, { useEffect, useState } from 'react';
import { LifeBuoy, Plus } from 'lucide-react';
import { Modal } from '../components/Modal.tsx';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import {
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_STYLES,
  formatDateTime,
} from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

interface TicketItem {
  id: string;
  ticketCode: string;
  category: string;
  status: string;
  subject: string;
  createdAt: number;
}

/** Trang danh sách ticket hỗ trợ và bảo hành của khách hàng. */
export function TicketsPage() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    void apiRequest<{ tickets: TicketItem[] }>('/api/tickets').then((res) => setTickets(res.tickets));
  }, [user]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ ticket: TicketItem }>('/api/tickets', {
        method: 'POST',
        body: JSON.stringify({ category: 'general_support', subject, description }),
      });
      setShowNew(false);
      navigate(`/tickets/${res.ticket.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tạo ticket thất bại');
    }
  };

  if (!user) {
    return (
      <div className="card-surface mx-auto max-w-md p-8 text-center">
        <Link to="/auth" className="btn-primary inline-flex px-5 py-2.5 text-sm">
          Đăng nhập để xem ticket
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl dark:text-zinc-50">
            Ticket hỗ trợ &amp; bảo hành
          </h1>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Trao đổi trực tiếp với quản trị viên về đơn hàng, lỗi tài khoản hoặc câu hỏi khác.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew(true)}
          className="btn-primary inline-flex cursor-pointer items-center gap-1.5 px-4 py-2 text-sm"
        >
          <Plus className="h-4 w-4" /> Tạo ticket mới
        </button>
      </div>

      {showNew && (
        <Modal
          title="Tạo ticket hỗ trợ mới"
          onClose={() => setShowNew(false)}
          onSubmit={handleCreate}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="btn-secondary cursor-pointer px-4 py-2 text-sm"
              >
                Hủy
              </button>
              <button type="submit" className="btn-primary cursor-pointer px-4 py-2 text-sm">
                Gửi ticket
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Tiêu đề</label>
              <input
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Tóm tắt ngắn vấn đề cần hỗ trợ"
                className="input-field"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Nội dung chi tiết</label>
              <textarea
                required
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Mô tả chi tiết vấn đề..."
                className="input-field"
              />
            </div>
            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          </div>
        </Modal>
      )}

      <div className="card-surface overflow-hidden">
        {tickets.length === 0 ? (
          <div className="space-y-2 p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
            <LifeBuoy className="mx-auto h-8 w-8 text-zinc-400" />
            <p>Chưa có ticket nào.</p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/80">
            {tickets.map((ticket) => (
              <Link
                key={ticket.id}
                to={`/tickets/${ticket.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-zinc-50 sm:px-5 sm:py-4 dark:hover:bg-white/[0.03]"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-code font-semibold text-zinc-950 dark:text-zinc-100">
                      {ticket.ticketCode}
                    </span>
                    <span>· {TICKET_CATEGORY_LABELS[ticket.category] ?? ticket.category}</span>
                    <span>· {formatDateTime(ticket.createdAt)}</span>
                  </div>
                  <div className="mt-1 font-medium text-zinc-950 dark:text-zinc-100">{ticket.subject}</div>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    TICKET_STATUS_STYLES[ticket.status] ?? ''
                  }`}
                >
                  {TICKET_STATUS_LABELS[ticket.status] ?? ticket.status}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
