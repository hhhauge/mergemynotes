import type { Database, SqlValue, Statement } from "sql.js";

export type Row = Record<string, SqlValue>;

/** Liten hjelper rundt sql.js med gjenbruk av forberedte spørringer. */
export class Db {
  private cache = new Map<string, Statement>();
  raw: Database;
  constructor(raw: Database) {
    this.raw = raw;
  }

  private stmt(sql: string): Statement {
    let st = this.cache.get(sql);
    if (!st) {
      st = this.raw.prepare(sql);
      this.cache.set(sql, st);
    }
    return st;
  }

  all<T = Row>(sql: string, params: SqlValue[] = []): T[] {
    const st = this.stmt(sql);
    st.bind(params);
    const out: T[] = [];
    while (st.step()) out.push(st.getAsObject() as T);
    st.reset();
    return out;
  }

  get<T = Row>(sql: string, params: SqlValue[] = []): T | undefined {
    const st = this.stmt(sql);
    st.bind(params);
    const row = st.step() ? (st.getAsObject() as T) : undefined;
    st.reset();
    return row;
  }

  value(sql: string, params: SqlValue[] = []): SqlValue | undefined {
    const st = this.stmt(sql);
    st.bind(params);
    const v = st.step() ? st.get()[0] : undefined;
    st.reset();
    return v;
  }

  run(sql: string, params: SqlValue[] = []): void {
    const st = this.stmt(sql);
    st.run(params);
    st.reset();
  }

  /** Kjør en INSERT og returner ny rad-id. */
  insert(sql: string, params: SqlValue[] = []): number {
    this.run(sql, params);
    return Number(this.value("SELECT last_insert_rowid()"));
  }

  close(): void {
    for (const st of this.cache.values()) st.free();
    this.cache.clear();
  }
}
