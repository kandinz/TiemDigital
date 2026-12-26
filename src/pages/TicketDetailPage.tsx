import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { TICKET_CATEGORY_LABELS, TICKET_STATUS_LABELS, formatDateTime, formatVnd } from '../lib/format.ts';
import { Link } from '../lib/router.tsx';

interface TicketDetailData {
  ticket: {
    id: string;
    ticketCode: string;
    category: string;
    status: string;
    subject: string;
    description: string;
    resolutionAction: string | null;
    resolutionNote: string | null;
    resolutionCreditVnd: number;
    createdAt: number;
  };
  messages: Array<{ id: string; authorRole: string; body: string; createdAt: number }>;
  attachments: Array<{ id: string; fileName: string; url: string }>;
}

export function TicketDetailPage({ ticketId }: { ticketId: string }) {
  const [data, setData] = useState<TicketDetailData | null>(null);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<TicketDetailData>(`/api/tickets/${ticketId}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được ticket');
    }
  }, [ticketId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    await apiRequest(`/api/tickets/${ticketId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: reply.trim() }),
    });
    setReply('');
    await load();
  };

  if (error) {
    return <div className="card-surface p-6 text-sm text-[#9B1C1C]">{error}</div>;
  }
  if (!data) {
    return <div className="card-surface h-64 animate-pulse" />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link to="/tickets" className="inline-flex items-center gap-1.5 text-sm text-[#526075] hover:text-[#0F172A]">
        <ArrowLeft className="h-4 w-4" /> Danh sách ticket
      </Link>

      <div className="card-surface p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-num text-sm font-semibold text-[#0B6E4F]">{data.ticket.ticketCode}</span>
          <span className="rounded-full border border-[#E4E8EF] bg-[#F7F8FA] px-2.5 py-0.5 text-xs font-medium">
            {TICKET_CATEGORY_LABELS[data.ticket.category]} · {TICKET_STATUS_LABELS[data.ticket.status]}
          </span>
        </div>
        <h1 className="text-xl font-bold text-[#0F172A]">{data.ticket.subject}</h1>
        {data.ticket.resolutionNote && (
          <div className="rounded-lg border border-[#B6DFD1] bg-[#EAF5F1] p-3 text-sm text-[#0B6E4F]">
            <strong>Kết quả xử lý:</strong> {data.ticket.resolutionNote}
            {data.ticket.resolutionCreditVnd > 0 && (
              <span className="ml-2 font-mono-num">(+{formatVnd(data.ticket.resolutionCreditVnd)} vào ví)</span>
            )}
          </div>
        )}
        {data.attachments.length > 0 && (
          <div className="flex flex-wrap gap-3 pt-2">
            {data.attachments.map((att) => (
              <a
                key={att.id}
                href={att.url}
                target="_blank"
                rel="noreferrer"
                className="overflow-hidden rounded-lg border border-[#E4E8EF] bg-[#F7F8FA]"
              >
                <img src={att.url} alt={att.fileName} className="h-24 w-24 object-cover" />
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        {data.messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-xl border p-4 text-sm ${
              msg.authorRole === 'admin'
                ? 'border-[#B6DFD1] bg-[#EAF5F1]/60'
                : msg.authorRole === 'system'
                  ? 'border-[#E4E8EF] bg-[#F7F8FA] text-[#526075]'
                  : 'border-[#E4E8EF] bg-white'
            }`}
          >
            <div className="mb-1 flex items-center justify-between text-xs text-[#526075]">
              <span className="font-semibold text-[#0F172A]">
                {msg.authorRole === 'admin' ? 'Admin' : msg.authorRole === 'system' ? 'Hệ thống' : 'Bạn'}
              </span>
              <span>{formatDateTime(msg.createdAt)}</span>
            </div>
            <p className="whitespace-pre-line">{msg.body}</p>
          </div>
        ))}
      </div>

      <form onSubmit={handleReply} className="card-surface p-4 flex gap-2">
        <input
          type="text"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Nhập phản hồi..."
          className="input-field"
        />
        <button type="submit" className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-sm cursor-pointer">
          <Send className="h-4 w-4" /> Gửi
        </button>
      </form>
    </div>
  );
}
