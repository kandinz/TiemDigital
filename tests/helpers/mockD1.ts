import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { join } from 'node:path';

function normalizeParam(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') {
    return value;
  }
  return String(value);
}

class MockD1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly sql: string;
  private readonly params: unknown[];

  constructor(db: DatabaseSync, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new MockD1PreparedStatement(this.db, this.sql, values) as unknown as D1PreparedStatement;
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const bound = this.params.map(normalizeParam);
    const row = stmt.get(...bound) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = { ...row };
    if (colName) {
      return (plain[colName] as T) ?? null;
    }
    return plain as T;
  }

  async all<T = unknown>(): Promise<D1Result<T>> {
    return this.execute<T>();
  }

  /** Chạy ngay, để `batch` không nhường lượt cho câu lệnh khác giữa giao dịch, giống D1 thật. */
  execute<T = unknown>(): D1Result<T> {
    const stmt = this.db.prepare(this.sql);
    const bound = this.params.map(normalizeParam);
    const isSelectLike = /^\s*(SELECT|PRAGMA|WITH)/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql);
    if (isSelectLike) {
      const rows = stmt.all(...bound).map((r) => ({ ...(r as Record<string, unknown>) })) as T[];
      return {
        results: rows,
        success: true,
        meta: { changes: 0, last_row_id: 0, duration: 0, served_by: 'mock', internal_stats: null, changed_db: false, size_after: 0, rows_read: rows.length, rows_written: 0 },
      };
    }
    const info = stmt.run(...bound);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
        duration: 0,
        served_by: 'mock',
        internal_stats: null,
        changed_db: Number(info.changes ?? 0) > 0,
        size_after: 0,
        rows_read: 0,
        rows_written: Number(info.changes ?? 0),
      },
    };
  }

  async run<T = unknown>(): Promise<D1Result<T>> {
    return this.all<T>();
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const stmt = this.db.prepare(this.sql);
    stmt.setReturnArrays(true);
    const bound = this.params.map(normalizeParam);
    return stmt.all(...bound) as unknown as T[];
  }
}

export function createMockD1(): { d1: D1Database; rawDb: DatabaseSync } {
  const rawDb = new DatabaseSync(':memory:');
  const schemaPath = join(process.cwd(), 'workers/db/schema.sql');
  const seedPath = join(process.cwd(), 'workers/db/seed.sql');
  rawDb.exec(readFileSync(schemaPath, 'utf8'));
  rawDb.exec(readFileSync(seedPath, 'utf8'));
  rawDb.exec('PRAGMA foreign_keys = ON;');

  const d1 = {
    prepare(sql: string) {
      return new MockD1PreparedStatement(rawDb, sql) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      rawDb.exec('BEGIN');
      try {
        const results = statements.map((stmt) => (stmt as unknown as MockD1PreparedStatement).execute<T>());
        rawDb.exec('COMMIT');
        return results;
      } catch (error) {
        rawDb.exec('ROLLBACK');
        throw error;
      }
    },
    async exec(sql: string): Promise<D1ExecResult> {
      rawDb.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
    withSession() {
      return d1;
    },
  } as unknown as D1Database;

  return { d1, rawDb };
}

/**
 * D1 thật trả lời qua mạng, nên yêu cầu khác có thể chen vào giữa hai câu lệnh.
 * Bọc D1 giả lập bằng hàm này khi kiểm tra các thao tác chạy cùng lúc.
 */
export function withLatency(db: D1Database, delayMs = 2): D1Database {
  const originals = new WeakMap<object, D1PreparedStatement>();
  const pause = () => new Promise((resolve) => setTimeout(resolve, delayMs));
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(stmt.bind(...values)),
      first: async () => {
        const row = await stmt.first();
        await pause();
        return row;
      },
      all: async () => {
        const result = await stmt.all();
        await pause();
        return result;
      },
      run: async () => {
        const result = await stmt.run();
        await pause();
        return result;
      },
    } as unknown as D1PreparedStatement;
    originals.set(wrapped, stmt);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: async (statements: D1PreparedStatement[]) => {
      const results = await db.batch(statements.map((stmt) => originals.get(stmt)!));
      await pause();
      return results;
    },
  } as unknown as D1Database;
}
