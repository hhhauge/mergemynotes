import { readFileSync } from "node:fs";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { Backup } from "../src/core/archive.ts";

export type SchemaVersion = 8 | 14 | 16;
const schemas = new Map<SchemaVersion, string>();
const schema = (v: SchemaVersion) => {
  if (!schemas.has(v)) schemas.set(v, readFileSync(new URL(`./fixtures/schema-v${v}.sql`, import.meta.url), "utf8"));
  return schemas.get(v)!;
};
let sql: Promise<SqlJsStatic> | undefined;
export const getSql = () => (sql ??= initSqlJs());

/** Create an empty database in the given format (default 16) and let `fill` insert test data. */
export async function makeBackup(name: string, fill: (db: Database) => void,
  opts: { schema?: SchemaVersion; modified?: string; files?: Record<string, Uint8Array> } = {}): Promise<Backup> {
  const v = opts.schema ?? 16;
  const SQL = await getSql();
  const db = new SQL.Database();
  db.exec(schema(v));
  db.exec("DROP TRIGGER IF EXISTS TR_Raise_Error_Before_Insert_LastModified");
  db.exec("INSERT INTO LastModified VALUES ('2026-01-01T00:00:00Z')");
  fill(db);
  const bytes = db.export();
  db.close();
  return {
    fileName: `${name}.jwlibrary`,
    manifest: {
      name: `${name}.jwlibrary`, creationDate: "2026-01-01T00:00:00+0100", version: 1, type: 0,
      userDataBackup: {
        lastModifiedDate: opts.modified ?? "2026-01-01T00:00:00+0100", deviceName: name,
        databaseName: v === 8 ? "user_data.db" : "userData.db", hash: "x", schemaVersion: v,
      },
    },
    db: bytes,
    files: opts.files ?? {},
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
  const hasCreated = db.exec("SELECT 1 FROM pragma_table_info('Note') WHERE name = 'Created'").length > 0;
  const values = [id, guid, opts.mark ?? null, loc, opts.title ?? null, content, opts.modified ?? "2026-01-01T00:00:00Z"];
  if (hasCreated) {
    db.run("INSERT INTO Note (NoteId, Guid, UserMarkId, LocationId, Title, Content, LastModified, Created, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [...values, "2026-01-01T00:00:00Z", verse === null ? 0 : 2, verse]);
  } else {
    db.run("INSERT INTO Note (NoteId, Guid, UserMarkId, LocationId, Title, Content, LastModified, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?,?,?)",
      [...values, verse === null ? 0 : 2, verse]);
  }
}

export async function open(b: Backup): Promise<Database> {
  return new (await getSql()).Database(b.db);
}

export function rows(db: Database, sql: string): Record<string, unknown>[] {
  const res = db.exec(sql)[0];
  if (!res) return [];
  return res.values.map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]])));
}

/** A playlist (Tag of type 2). */
export function playlist(db: Database, tagId: number, name: string) {
  db.run("INSERT INTO Tag (TagId, Type, Name) VALUES (?,2,?)", [tagId, name]);
}

/** A media file the user added (photo, video or thumbnail). */
export function media(db: Database, id: number, path: string, hash: string) {
  db.run("INSERT INTO IndependentMedia (IndependentMediaId, OriginalFilename, FilePath, MimeType, Hash) VALUES (?,?,?,'image/jpeg',?)",
    [id, `orig-${path}`, path, hash]);
}

/** A playlist item at `pos` in playlist `tag`, optionally showing a media file and a location. */
export function playlistItem(db: Database, id: number, tag: number, pos: number, label: string,
  opts: { media?: number; loc?: number; thumb?: string; marker?: { start: number; verse: number } } = {}) {
  db.run("INSERT INTO PlaylistItem (PlaylistItemId, Label, Accuracy, EndAction, ThumbnailFilePath) VALUES (?,?,1,0,?)",
    [id, label, opts.thumb ?? null]);
  if (opts.media !== undefined) {
    db.run("INSERT INTO PlaylistItemIndependentMediaMap (PlaylistItemId, IndependentMediaId, DurationTicks) VALUES (?,?,40000000)", [id, opts.media]);
  }
  if (opts.loc !== undefined) {
    db.run("INSERT INTO PlaylistItemLocationMap (PlaylistItemId, LocationId, MajorMultimediaType, BaseDurationTicks) VALUES (?,?,2,NULL)", [id, opts.loc]);
  }
  if (opts.marker) {
    db.run("INSERT INTO PlaylistItemMarker (PlaylistItemMarkerId, PlaylistItemId, Label, StartTimeTicks, DurationTicks, EndTransitionDurationTicks) VALUES (?,?,'m',?,1000,0)",
      [id * 100, id, opts.marker.start]);
    db.run("INSERT INTO PlaylistItemMarkerBibleVerseMap (PlaylistItemMarkerId, VerseId) VALUES (?,?)", [id * 100, opts.marker.verse]);
  }
  db.run("INSERT INTO TagMap (PlaylistItemId, TagId, Position) VALUES (?,?,?)", [id, tag, pos]);
}
