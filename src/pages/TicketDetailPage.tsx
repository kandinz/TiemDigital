import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  TICKET_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  TICKET_STATUS_STYLES,
  formatDateTime,
  formatVnd,
} from '../lib/format.ts';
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

/** Trang chi tiết ticket hiển thị kết quả xử lý, ảnh bằng chứng và luồng trao đổi. */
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
    return (
      <div className="card-surface mx-auto max-w-xl p-6 text-sm text-red-600 dark:text-red-400">
        {error}
      </div>
    );
  }
  if (!data) {
    return <div className="card-surface mx-auto h-64 max-w-3xl animate-pulse bg-zinc-200/40 dark:bg-zinc-900/70" />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/tickets"
        className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Danh sách ticket
      </Link>

      <div className="card-surface space-y-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-num text-sm font-semibold text-cyan-700 dark:text-cyan-400">
            {data.ticket.ticketCode}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
              TICKET_STATUS_STYLES[data.ticket.status] ?? ''
            }`}
          >
            {TICKET_CATEGORY_LABELS[data.ticket.category]} · {TICKET_STATUS_LABELS[data.ticket.status]}
          </span>
        </div>
        <h1 className="text-xl font-bold text-zinc-950 dark:text-zinc-50">{data.ticket.subject}</h1>
        {data.ticket.resolutionNote && (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-sm text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/10 dark:text-emerald-200">
            <strong>Kết quả xử lý:</strong> {data.ticket.resolutionNote}
            {data.ticket.resolutionCreditVnd > 0 && (
              <span className="font-mono-num ml-2 font-semibold">
                (+{formatVnd(data.ticket.resolutionCreditVnd)} vào ví)
              </span>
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
                className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950"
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
            className={`rounded-2xl border p-4 text-sm ${
              msg.authorRole === 'admin'
                ? 'border-cyan-500/25 bg-cyan-500/10 dark:border-cyan-400/25 dark:bg-cyan-400/10'
                : msg.authorRole === 'system'
                  ? 'border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400'
                  : 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900'
            }`}
          >
            <div className="mb-1 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                {msg.authorRole === 'admin' ? 'Admin' : msg.authorRole === 'system' ? 'Hệ thống' : 'Bạn'}
              </span>
              <span>{formatDateTime(msg.createdAt)}</span>
            </div>
            <p className="whitespace-pre-line">{msg.body}</p>
          </div>
        ))}
      </div>

      <form onSubmit={handleReply} className="card-surface flex gap-2 p-4">
        <input
          type="text"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder="Nhập phản hồi..."
          className="input-field"
        />
        <button
          type="submit"
          className="btn-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 px-4 py-2 text-sm"
        >
          <Send className="h-4 w-4" /> Gửi
        </button>
      </form>
    </div>
  );
}
