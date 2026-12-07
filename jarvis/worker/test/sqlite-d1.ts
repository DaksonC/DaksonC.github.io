// The worker tsconfig has Workers types only, so the Node built-ins are loaded at runtime with minimal local types.
interface SqliteStatement {
  get(...values: unknown[]): unknown;
  all(...values: unknown[]): unknown[];
  run(...values: unknown[]): unknown;
}
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}
const nodeModule = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { DatabaseSync } = (await nodeModule('sqlite')) as { DatabaseSync: new (path: string) => SqliteDatabase };
const { readdirSync, readFileSync } = (await nodeModule('fs')) as {
  readdirSync: (dir: URL) => string[];
  readFileSync: (file: URL, enc: 'utf8') => string;
};
const MIGRATIONS = new URL('../migrations/', (import.meta as unknown as { url: string }).url);

/**
 * A real SQLite (node:sqlite) behind the slice of the D1 API the Worker uses: prepare/bind/first/all/run and batch.
 * Runs the repository's migrations, so tests exercise the actual schema and upserts.
 */
export class SqliteD1 {
  readonly db = new DatabaseSync(':memory:');

  constructor(migrations: string[] = ['0003_stats.sql']) {
    const files = readdirSync(MIGRATIONS).filter((f) => migrations.includes(f));
    for (const f of files) this.db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  }

  prepare(sql: string) {
    // D1 numbers its parameters ?1, ?2...; node:sqlite accepts the same syntax with positional values.
    let values: unknown[] = [];
    const stmt = {
      sql,
      bind: (...v: unknown[]) => {
        values = v.map((x) => (typeof x === 'boolean' ? Number(x) : x));
        return stmt;
      },
      first: async <T>() => (this.db.prepare(sql).get(...values) ?? null) as T | null,
      all: async <T>() => ({ results: this.db.prepare(sql).all(...values) as T[], success: true }),
      run: async () => {
        this.db.prepare(sql).run(...values);
        return { success: true, meta: {} };
      },
    };
    return stmt;
  }

  async batch(statements: Array<{ run: () => Promise<unknown> }>) {
    this.db.exec('BEGIN');
    try {
      const out = [];
      for (const s of statements) out.push(await s.run());
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  rows(sql: string): Array<Record<string, unknown>> {
    return this.db.prepare(sql).all() as Array<Record<string, unknown>>;
  }
}
