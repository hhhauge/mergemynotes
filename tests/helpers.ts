import { readFileSync } from "node:fs";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { Backup } from "../src/core/archive.ts";

const SCHEMA = readFileSync(new URL("./fixtures/schema-v16.sql", import.meta.url), "utf8");
let sql: Promise<SqlJsStatic> | undefined;
export const getSql = () => (sql ??= initSqlJs());

/** Create an empty v16 database and let `fill` insert test data. */
export async function makeBackup(name: string, fill: (db: Database) => void): Promise<Backup> {
  const SQL = await getSql();
  const db = new SQL.Database();
  db.exec(SCHEMA);
  db.exec("DROP TRIGGER TR_Raise_Error_Before_Insert_LastModified");
  db.exec("INSERT INTO LastModified VALUES ('2026-01-01T00:00:00Z')");
  fill(db);
  const bytes = db.export();
  db.close();
  return {
    fileName: `${name}.jwlibrary`,
    manifest: {
      name: `${name}.jwlibrary`, creationDate: "2026-01-01T00:00:00+0100", version: 1, type: 0,
      userDataBackup: { lastModifiedDate: "2026-01-01T00:00:00+0100", deviceName: name, databaseName: "userData.db", hash: "x", schemaVersion: 16 },
    },
    db: bytes,
    files: {},
  };
}

/** Bible chapter location: Matthew (40) chapter `ch` in nwtsty, Norwegian (MepsLanguage 2). */
export function chapter(db: Database, id: number, ch: number) {
  db.run("INSERT INTO Location (LocationId, BookNumber, ChapterNumber, KeySymbol, MepsLanguage, Type) VALUES (?,40,?,'nwtsty',2,0)", [id, ch]);
}

export function mark(db: Database, id: number, guid: string, loc: number, verse: number, start: number, end: number, color = 1) {
  db.run("INSERT INTO UserMark (UserMarkId, ColorIndex, LocationId, StyleIndex, UserMarkGuid, Version) VALUES (?,?,?,0,?,1)", [id, color, loc, guid]);
  db.run("INSERT INTO BlockRange (BlockType, Identifier, StartToken, EndToken, UserMarkId) VALUES (2,?,?,?,?)", [verse, start, end, id]);
}

export function note(db: Database, id: number, guid: string, loc: number | null, verse: number | null, content: string,
  opts: { mark?: number; modified?: string; title?: string } = {}) {
  db.run(
    "INSERT INTO Note (NoteId, Guid, UserMarkId, LocationId, Title, Content, LastModified, Created, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [id, guid, opts.mark ?? null, loc, opts.title ?? null, content, opts.modified ?? "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z",
      verse === null ? 0 : 2, verse],
  );
}

export async function open(b: Backup): Promise<Database> {
  return new (await getSql()).Database(b.db);
}

export function rows(db: Database, sql: string): Record<string, unknown>[] {
  const res = db.exec(sql)[0];
  if (!res) return [];
  return res.values.map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]])));
}
