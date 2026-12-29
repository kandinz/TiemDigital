import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { AUDIT_ACTION_LABELS, formatDateTime } from '../../lib/format.ts';
import {
  DataTable,
  EmptyState,
  ListSearchInput,
  LoadError,
  Loading,
  PageHeader,
  ROW_BUTTON_CLASS,
  useTableSort,
} from './adminParts.tsx';

interface AuditRow {
  id: string;
  actorUsername: string | null;
  actorRole: string;
  severity: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadataJson: string;
  createdAt: number;
}

function formatMetadata(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.entries(parsed)
      .filter(([, val]) => val !== null && val !== undefined && val !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(', ');
  } catch {
    return raw;
  }
}

const SEVERITY_STYLES: Record<string, string> = {
  info: 'bg-zinc-500/10 text-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-300',
  warn: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  critical: 'bg-red-500/15 text-red-700 dark:bg-red-400/15 dark:text-red-300',
};

/** Trang xem nhật ký kiểm toán các thao tác quản trị và cảnh báo hệ thống. */
export function AdminAudit() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [severity, setSeverity] = useState('');
  const [actionQuery, setActionQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (severity) params.set('severity', severity);
      if (actionQuery.trim()) params.set('action', actionQuery.trim());
      const qs = params.toString();
      const res = await apiRequest<{ logs: AuditRow[] }>(
        `/api/admin/finance/audit-logs${qs ? `?${qs}` : ''}`,
      );
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được nhật ký');
    } finally {
      setLoading(false);
    }
  }, [severity, actionQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  const sorted = useTableSort(logs, [
    (l) => l.createdAt,
    (l) => l.severity,
    (l) => l.actorUsername ?? l.actorRole,
    (l) => AUDIT_ACTION_LABELS[l.action] ?? l.action,
    (l) => l.entityType,
  ]);

  return (
    <>
      <PageHeader
        title="Nhật ký hệ thống"
        description="150 sự kiện kiểm toán gần nhất (thao tác admin, đối soát ví, cảnh báo giá)."
      >
        <button type="button" onClick={() => void load()} className={ROW_BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" /> Làm mới
        </button>
      </PageHeader>

      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <ListSearchInput
          value={actionQuery}
          onChange={setActionQuery}
          placeholder="Lọc theo mã hành động..."
        />
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="input-field w-full sm:w-44"
        >
          <option value="">Mọi mức độ</option>
          <option value="info">Thông tin (info)</option>
          <option value="warn">Cảnh báo (warn)</option>
          <option value="critical">Nghiêm trọng (critical)</option>
        </select>
      </div>

      {error && <LoadError message={error} onRetry={() => void load()} />}
      {loading && <Loading />}
      {!loading && !error && logs.length === 0 && (
        <EmptyState message="Không có bản ghi nhật ký nào khớp bộ lọc." />
      )}
      {!loading && !error && logs.length > 0 && (
        <DataTable
          className="mt-4"
          minWidth={840}
          sort={sorted.sort}
          onSort={sorted.toggle}
          columns={[
            { label: 'Thời gian' },
            { label: 'Mức' },
            { label: 'Người thực hiện' },
            { label: 'Hành động' },
            { label: 'Đối tượng & Chi tiết' },
          ]}
        >
          {sorted.rows.map((log) => {
            const detailText = formatMetadata(log.metadataJson);
            return (
              <tr key={log.id} className="align-top">
                <td className="whitespace-nowrap py-3 pr-4 text-xs text-zinc-500">
                  {formatDateTime(log.createdAt)}
                </td>
                <td className="py-3 pr-4">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium uppercase ${
                      SEVERITY_STYLES[log.severity] ?? ''
                    }`}
                  >
                    {log.severity}
                  </span>
                </td>
                <td className="py-3 pr-4 text-xs font-medium">
                  {log.actorUsername ?? log.actorRole}
                </td>
                <td className="whitespace-nowrap py-3 pr-4 text-xs font-medium">
                  {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                </td>
                <td className="max-w-md py-3 text-xs text-zinc-500 dark:text-zinc-400">
                  <div className="font-mono-num text-zinc-700 dark:text-zinc-300">
                    {log.entityType}
                    {log.entityId ? `: ${log.entityId}` : ''}
                  </div>
                  {detailText && <div className="mt-0.5 break-words">{detailText}</div>}
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}
    </>
  );
}
