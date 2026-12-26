import React, { useEffect, useState } from 'react';
import { LifeBuoy, Plus } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_LABELS, formatDateTime } from '../lib/format.ts';
import { Link, useRouter } from '../lib/router.tsx';

interface TicketItem {
  id: string;
  ticketCode: string;
  category: string;
  status: string;
  subject: string;
  createdAt: number;
}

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
      navigate(`/tickets/${res.ticket.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tạo ticket thất bại');
    }
  };

  if (!user) {
    return (
      <div className="card-surface p-8 text-center">
        <Link to="/auth" className="btn-primary inline-flex px-4 py-2 text-sm">Đăng nhập để xem ticket</Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-[#0F172A]">Ticket hỗ trợ &amp; bảo hành</h1>
        <button type="button" onClick={() => setShowNew((v) => !v)} className="btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-sm cursor-pointer">
          <Plus className="h-4 w-4" /> Tạo ticket mới
        </button>
      </div>

      {showNew && (
        <form onSubmit={handleCreate} className="card-surface p-5 space-y-3">
          <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Tiêu đề cần hỗ trợ" className="input-field" />
          <textarea required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Mô tả chi tiết vấn đề..." className="input-field" />
          {error && <p className="text-xs text-[#9B1C1C]">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowNew(false)} className="btn-secondary px-3 py-1.5 text-sm cursor-pointer">Đóng</button>
            <button type="submit" className="btn-primary px-4 py-1.5 text-sm cursor-pointer">Gửi ticket</button>
          </div>
        </form>
      )}

      <div className="card-surface overflow-hidden">
        {tickets.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#526075] space-y-2">
            <LifeBuoy className="mx-auto h-7 w-7 text-[#94A3B8]" />
            <p>Chưa có ticket nào.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#EFF2F6]">
            {tickets.map((ticket) => (
              <Link key={ticket.id} to={`/tickets/${ticket.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-[#F7F8FA]">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#526075]">
                    <span className="font-mono-num font-semibold text-[#0F172A]">{ticket.ticketCode}</span>
                    <span>· {TICKET_CATEGORY_LABELS[ticket.category] ?? ticket.category}</span>
                    <span>· {formatDateTime(ticket.createdAt)}</span>
                  </div>
                  <div className="mt-1 font-medium text-[#0F172A]">{ticket.subject}</div>
                </div>
                <span className="rounded-full border border-[#E4E8EF] bg-[#F7F8FA] px-2.5 py-0.5 text-xs font-medium text-[#0F172A]">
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
