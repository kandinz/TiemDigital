import { createId } from '../lib/ids.ts';

export type AuditSeverity = 'info' | 'warn' | 'critical';

export interface AuditLogInput {
  actorId: string | null;
  actorRole: string;
  severity?: AuditSeverity;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  nowMs?: number;
}

/**
 * Ghi nhật ký kiểm toán bất biến cho mọi thao tác tiền tệ, bảo mật, thanh toán và xử lý ticket.
 */
export async function recordAuditLog(db: D1Database, input: AuditLogInput): Promise<void> {
  const id = createId('aud');
  await db
    .prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_role, severity, action, entity_type, entity_id, metadata_json, created_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(
      id,
      input.actorId,
      input.actorRole,
      input.severity ?? 'info',
      input.action,
      input.entityType,
      input.entityId ?? null,
      JSON.stringify(input.metadata ?? {}),
      input.nowMs ?? Date.now(),
    )
    .run();
}
