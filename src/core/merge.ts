import type { SqlJsStatic } from "sql.js";
import { type Backup, type Manifest, formatLocalDate, formatLocalTimestamp, sha256Hex } from "./archive.ts";
import { Db } from "./db.ts";
import {
  LOCATION_COLUMNS, type Mark, type Note, type Snapshot, bookmarkKey, inputKey, loadSnapshot,
  locationKey, noteSignature, sameMark, sameNoteText, tagKey,
} from "./snapshot.ts";
import { PlaylistWriter, hasModernPlaylists, playlistItemKey } from "./playlists.ts";
import { subtract } from "./ranges.ts";

/**
 * Backup format versions that have been checked against real backups. The core tables are the
 * same in all of them; newer versions only add columns (Note.Created; Location.Specialty and
 * Location.Edition in 16), which are filled in or left empty when older data is upgraded.
 */
export const SUPPORTED_SCHEMA_VERSIONS = [8, 14, 16];

const REQUIRED_TABLES: Record<string, string[]> = {
  Location: ["LocationId", "BookNumber", "ChapterNumber", "DocumentId", "Track", "IssueTagNumber", "KeySymbol", "MepsLanguage", "Type", "Title"],
  UserMark: ["UserMarkId", "ColorIndex", "LocationId", "StyleIndex", "UserMarkGuid", "Version"],
  BlockRange: ["BlockRangeId", "BlockType", "Identifier", "StartToken", "EndToken", "UserMarkId"],
  Note: ["NoteId", "Guid", "UserMarkId", "LocationId", "Title", "Content", "LastModified", "BlockType", "BlockIdentifier"],
  Tag: ["TagId", "Type", "Name"],
  TagMap: ["TagMapId", "PlaylistItemId", "LocationId", "NoteId", "TagId", "Position"],
  Bookmark: ["BookmarkId", "LocationId", "PublicationLocationId", "Slot", "Title", "Snippet", "BlockType", "BlockIdentifier"],
  InputField: ["LocationId", "TextTag", "Value"],
  LastModified: ["LastModified"],
  PlaylistItem: ["PlaylistItemId"],
};

/** A backup this much older than the newest one may bring back things deleted since. */
const OLD_BACKUP_MS = 30 * 24 * 3600 * 1000;

/** Largest share of the previous merged file a device may lack and still count as “synced”. */
const SYNCED_MAX_MISSING = 0.2;

export type WarningCode = "playlists-not-merged" | "not-synced-with-base" | "bookmarks-dropped" | "old-backup" | "media-missing";

export interface SourceReport {
  fileName: string;
  deviceName: string;
  schemaVersion: number;
  notes: number;
  marks: number;
  /** null when no previous merged file was given */
  synced: boolean | null;
}

export interface MergeReport {
  sources: SourceReport[];
  /** Format version of the result: the newest among the inputs. Older inputs are upgraded to it. */
  schemaVersion: number;
  result: { notes: number; marks: number; tags: number; bookmarks: number; inputs: number; playlists: number; playlistItems: number };
  /** What came in from devices other than the first (priority) one. */
  added: { notes: number; marks: number; tags: number; tagLinks: number; bookmarks: number; inputs: number; playlistItems: number };
  sharedMarks: number;
  sharedNotes: number;
  sharedPlaylistItems: number;
  updatedMarks: number;
  updatedNotes: number;
  updatedInputs: number;
  duplicateNotes: number;
  trimmedMarks: number;
  coveredMarks: number;
  splitMarks: number;
  relinkedNotes: number;
  movedBookmarks: number;
  droppedBookmarks: number;
  deleted: { marks: number; notes: number; tags: number; tagLinks: number; bookmarks: number; inputs: number; playlistItems: number };
  warnings: { code: WarningCode; source?: string; count?: number }[];
}

export interface MergeOptions {
  /** The previous merged file. Enables deletions (three-way merge). */
  base?: Backup;
  deviceName?: string;
  now?: Date;
}

export interface MergeResult {
  backup: Backup;
  report: MergeReport;
}

export type MergeErrorCode = "no-input" | "unsupported-schema" | "unexpected-structure" | "integrity";

export class MergeError extends Error {
  code: MergeErrorCode;
  constructor(code: MergeErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function parseTs(s: string | null | undefined): number {
  if (!s) return -Infinity;
  let t = s.trim().replace(/Z$/, "+00:00");
  if (/[+-]\d{4}$/.test(t)) t = `${t.slice(0, -2)}:${t.slice(-2)}`;
  const v = Date.parse(t);
  return Number.isNaN(v) ? -Infinity : v;
}

function validate(b: Backup, db: Db) {
  const v = b.manifest.userDataBackup.schemaVersion;
  if (!SUPPORTED_SCHEMA_VERSIONS.includes(v)) {
    throw new MergeError("unsupported-schema",
      `${b.fileName}: schema version ${v} is not supported (supported: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")})`);
  }
  for (const [table, cols] of Object.entries(REQUIRED_TABLES)) {
    const have = new Set(db.all<{ name: string }>(`PRAGMA table_info("${table}")`).map((r) => r.name));
    const missing = cols.filter((c) => !have.has(c));
    if (missing.length) {
      throw new MergeError("unexpected-structure", `${b.fileName}: table ${table} lacks ${missing.join(", ")}`);
    }
  }
}

/**
 * Merges backups. The first in the list has the highest priority: it wins where highlights
 * overlap. The result is built on the backup with the newest format (the first of those if
 * several), whose playlists and media files are kept.
 */
export async function mergeBackups(SQL: SqlJsStatic, backups: Backup[], opts: MergeOptions = {}): Promise<MergeResult> {
  if (backups.length === 0) throw new MergeError("no-input", "No backups given");
  const now = opts.now ?? new Date();
  const opened: Db[] = [];
  const open = (b: Backup) => {
    const db = new Db(new SQL.Database(b.db));
    opened.push(db);
    validate(b, db);
    return db;
  };

  try {
    const dbs = backups.map(open);
    const snaps = dbs.map(loadSnapshot);
    const base = opts.base ? loadSnapshot(open(opts.base)) : null;

    const report: MergeReport = {
      schemaVersion: Math.max(...backups.map((b) => b.manifest.userDataBackup.schemaVersion)),
      sources: backups.map((b, i) => ({
        fileName: b.fileName, deviceName: b.manifest.userDataBackup.deviceName,
        schemaVersion: b.manifest.userDataBackup.schemaVersion,
        notes: snaps[i].notes.size, marks: snaps[i].marks.size, synced: null,
      })),
      result: { notes: 0, marks: 0, tags: 0, bookmarks: 0, inputs: 0, playlists: 0, playlistItems: 0 },
      added: { notes: 0, marks: 0, tags: 0, tagLinks: 0, bookmarks: 0, inputs: 0, playlistItems: 0 },
      sharedMarks: 0, sharedNotes: 0, sharedPlaylistItems: 0, updatedMarks: 0, updatedNotes: 0, updatedInputs: 0, duplicateNotes: 0,
      trimmedMarks: 0, coveredMarks: 0, splitMarks: 0, relinkedNotes: 0, movedBookmarks: 0, droppedBookmarks: 0,
      deleted: { marks: 0, notes: 0, tags: 0, tagLinks: 0, bookmarks: 0, inputs: 0, playlistItems: 0 },
      warnings: [],
    };

    if (!base) {
      const changed = backups.map((b) => parseTs(b.manifest.userDataBackup.lastModifiedDate));
      const newest = Math.max(...changed);
      changed.forEach((t, i) => {
        if (Number.isFinite(t) && newest - t > OLD_BACKUP_MS) {
          report.warnings.push({ code: "old-backup", source: backups[i].fileName });
        }
      });
    }

    // ---------- 1. Find deletions (needs the previous merged file) ----------
    const del = {
      marks: new Set<string>(), notes: new Set<string>(), tags: new Set<string>(),
      tagLinks: new Set<string>(), bookmarks: new Set<string>(), inputs: new Set<string>(),
    };
    if (base) {
      const baseSize = base.marks.size + base.notes.size;
      const synced = snaps.map((s, i) => {
        let missing = 0;
        for (const g of base.marks.keys()) if (!s.marks.has(g)) missing++;
        for (const g of base.notes.keys()) if (!s.notes.has(g)) missing++;
        const ok = baseSize === 0 || missing / baseSize <= SYNCED_MAX_MISSING;
        report.sources[i].synced = ok;
        if (!ok) report.warnings.push({ code: "not-synced-with-base", source: backups[i].fileName });
        return ok;
      });
      const deleters = snaps.filter((_, i) => synced[i]);
      const gone = <T>(key: string, pick: (s: Snapshot) => Map<string, T>) => deleters.some((s) => !pick(s).has(key));

      for (const [g, bm] of base.marks) {
        if (!gone(g, (s) => s.marks)) continue;
        const changedElsewhere = snaps.some((s) => s.marks.has(g) && !sameMark(s.marks.get(g)!, bm));
        if (!changedElsewhere) del.marks.add(g);
      }
      for (const [g, bn] of base.notes) {
        if (!gone(g, (s) => s.notes)) continue;
        const changedElsewhere = snaps.some((s) => s.notes.has(g) && !sameNoteText(s.notes.get(g)!, bn));
        if (!changedElsewhere) del.notes.add(g);
      }
      // Playlist items are recognised by playlist name + content
      const plKeys = (s: Snapshot) => {
        const keys = new Set<string>();
        for (const [name, items] of s.playlists?.lists ?? []) for (const { sig } of items) keys.add(playlistItemKey(name, sig));
        return keys;
      };
      const basePl = plKeys(base);
      const snapPl = snaps.map((s) => (s.playlists ? plKeys(s) : null));
      const delPl = new Set<string>();
      for (const k of basePl) {
        if (snaps.some((s, i) => synced[i] && snapPl[i] && !snapPl[i]!.has(k))) delPl.add(k);
      }
      for (const [k, t] of base.tags) {
        if (!gone(k, (s) => s.tags)) continue;
        const usedNewly = t.type === 2
          ? snapPl.some((keys) => [...(keys ?? [])].some((pk) => pk.startsWith(`${t.name}\u0000`) && !basePl.has(pk)))
          : snaps.some((s) => [...s.tagLinks.entries()].some(([lk, l]) => l.tag === k && !base.tagLinks.has(lk)));
        if (!usedNewly) del.tags.add(k);
      }
      for (const [k, l] of base.tagLinks) if (gone(k, (s) => s.tagLinks) || del.tags.has(l.tag)) del.tagLinks.add(k);
      for (const k of base.bookmarks.keys()) if (gone(k, (s) => s.bookmarks)) del.bookmarks.add(k);
      for (const [k, bi] of base.inputs) {
        if (!gone(k, (s) => s.inputs)) continue;
        if (!snaps.some((s) => s.inputs.has(k) && s.inputs.get(k)!.value !== bi.value)) del.inputs.add(k);
      }
      for (const s of snaps) {
        for (const g of del.marks) s.marks.delete(g);
        for (const g of del.notes) s.notes.delete(g);
        for (const k of del.tags) s.tags.delete(k);
        for (const [k, l] of s.tagLinks) {
          if (del.tagLinks.has(k) || del.tags.has(l.tag) || (l.noteGuid && del.notes.has(l.noteGuid))) s.tagLinks.delete(k);
        }
        for (const k of del.bookmarks) s.bookmarks.delete(k);
        for (const k of del.inputs) s.inputs.delete(k);
        for (const [name, items] of s.playlists?.lists ?? []) {
          if (del.tags.has(`2|${name}`)) s.playlists!.lists.delete(name);
          else s.playlists!.lists.set(name, items.filter(({ sig }) => !delPl.has(playlistItemKey(name, sig))));
        }
      }
      report.deleted = {
        marks: del.marks.size, notes: del.notes.size, tags: del.tags.size,
        tagLinks: del.tagLinks.size, bookmarks: del.bookmarks.size, inputs: del.inputs.size, playlistItems: delPl.size,
      };
    }

    // ---------- 2. Prepare the result: the newest-format database emptied of user data ----------
    const tpl = backups.findIndex((b) => b.manifest.userDataBackup.schemaVersion === report.schemaVersion);
    const out = new Db(new SQL.Database(backups[tpl].db));
    opened.push(out);
    const outCols = (table: string) => new Set(out.all<{ name: string }>(`PRAGMA table_info("${table}")`).map((r) => r.name));
    const locCols = LOCATION_COLUMNS.filter((c) => outCols("Location").has(c));
    const noteHasCreated = outCols("Note").has("Created");
    out.run("PRAGMA foreign_keys = OFF");
    out.run("BEGIN");
    out.run("DELETE FROM TagMap WHERE PlaylistItemId IS NULL");
    out.run("DELETE FROM BlockRange");
    out.run("DELETE FROM Note");
    out.run("DELETE FROM UserMark");
    out.run("DELETE FROM Bookmark");
    out.run("DELETE FROM InputField");
    // Playlists are rebuilt from all devices when the result's format supports it (14 and later).
    // With only format 8 files, the priority file's playlists are kept as they are.
    const playlists = hasModernPlaylists(out) ? new PlaylistWriter(out) : null;
    const outFiles: Record<string, Uint8Array> = { ...backups[tpl].files };
    if (playlists) for (const p of PlaylistWriter.clear(out)) delete outFiles[p];
    for (const k of del.tags) {
      const [type, ...rest] = k.split("|");
      out.run(`DELETE FROM Tag WHERE Type = ? AND Name = ? ${playlists ? "" : "AND Type != 2"} AND TagId NOT IN (SELECT TagId FROM TagMap)`,
        [Number(type), rest.join("|")]);
    }

    const locId = new Map<string, number>();
    for (const r of out.all("SELECT * FROM Location")) locId.set(locationKey(r), Number(r.LocationId));
    const ensureLoc = (key: string, s: Snapshot): number => {
      const have = locId.get(key);
      if (have !== undefined) return have;
      const row = s.locations.get(key)!;
      const id = out.insert(
        `INSERT INTO Location (${locCols.join(",")}) VALUES (${locCols.map(() => "?").join(",")})`,
        locCols.map((c) => row[c] ?? null),
      );
      locId.set(key, id);
      return id;
    };

    const tagId = new Map<string, number>();
    for (const r of out.all("SELECT TagId, Type, Name FROM Tag")) tagId.set(`${r.Type}|${r.Name}`, Number(r.TagId));
    const nextPos = new Map<number, number>();
    for (const r of out.all("SELECT TagId, MAX(Position) AS p FROM TagMap GROUP BY TagId")) nextPos.set(Number(r.TagId), Number(r.p) + 1);

    // State of the result
    const markId = new Map<string, number>();          // GUID -> UserMarkId
    const markModel = new Map<string, Mark>();
    const coveredBy = new Map<string, number>();       // GUID of a removed highlight -> UserMarkId that covers it
    const rangeIndex = new Map<string, { start: number; end: number; id: number }[]>();
    const noteId = new Map<string, number>();
    const noteModel = new Map<string, Note>();
    const noteBySig = new Map<string, number>();
    const linkSeen = new Set<string>();
    const bookmarkSeen = new Set<string>();
    const slotsUsed = new Map<number, Set<number>>();
    const inputModel = new Map<string, string>();

    const insertMark = (m: Mark, guid: string, loc: number, ranges: Mark["ranges"]) => {
      const id = out.insert("INSERT INTO UserMark (ColorIndex, LocationId, StyleIndex, UserMarkGuid, Version) VALUES (?,?,?,?,?)",
        [m.color, loc, m.style, guid, m.version]);
      for (const r of ranges) {
        out.run("INSERT INTO BlockRange (BlockType, Identifier, StartToken, EndToken, UserMarkId) VALUES (?,?,?,?,?)",
          [r.blockType, r.identifier, r.start, r.end, id]);
      }
      return id;
    };

    // ---------- 3. Add each device in priority order ----------
    snaps.forEach((s, dev) => {
      const primary = dev === 0;
      const pendingRanges: [string, { start: number; end: number; id: number }][] = [];

      // Highlights
      for (const m of s.marks.values()) {
        const loc = ensureLoc(m.loc, s);
        const existing = markModel.get(m.guid);
        if (existing) {
          const b = base?.marks.get(m.guid);
          if (b && sameMark(existing, b) && !sameMark(m, b)) {
            const id = markId.get(m.guid)!;
            out.run("UPDATE UserMark SET ColorIndex = ?, StyleIndex = ? WHERE UserMarkId = ?", [m.color, m.style, id]);
            out.run("DELETE FROM BlockRange WHERE UserMarkId = ?", [id]);
            for (const r of m.ranges) {
              out.run("INSERT INTO BlockRange (BlockType, Identifier, StartToken, EndToken, UserMarkId) VALUES (?,?,?,?,?)",
                [r.blockType, r.identifier, r.start, r.end, id]);
            }
            markModel.set(m.guid, m);
            report.updatedMarks++;
          } else {
            report.sharedMarks++;
          }
          continue;
        }
        // Cut away whatever overlaps highlights from higher-priority devices
        const pieces: Mark["ranges"] = [];
        const covering = new Set<number>();
        for (const r of m.ranges) {
          const cuts: [number, number][] = [];
          for (const o of rangeIndex.get(`${loc}|${r.blockType}|${r.identifier}`) ?? []) {
            if (o.start <= r.end && r.start <= o.end) {
              cuts.push([o.start, o.end]);
              covering.add(o.id);
            }
          }
          for (const [a, z] of subtract([[r.start, r.end]], cuts)) pieces.push({ ...r, start: a, end: z });
        }
        if (pieces.length === 0) {
          coveredBy.set(m.guid, Math.min(...covering));
          report.coveredMarks++;
          continue;
        }
        if (covering.size) report.trimmedMarks++;
        // A highlight can have at most one range per paragraph; extra pieces become highlights of their own
        const groups: Mark["ranges"][] = [];
        for (const p of pieces) {
          let g = groups.find((g) => !g.some((x) => x.blockType === p.blockType && x.identifier === p.identifier));
          if (!g) groups.push((g = []));
          g.push(p);
        }
        groups.forEach((g, gi) => {
          const guid = gi === 0 ? m.guid : crypto.randomUUID().toUpperCase();
          const id = insertMark(m, guid, loc, g);
          for (const r of g) pendingRanges.push([`${loc}|${r.blockType}|${r.identifier}`, { start: r.start, end: r.end, id }]);
          markId.set(guid, id);
          markModel.set(guid, { ...m, guid, ranges: g });
          if (gi > 0) report.splitMarks++;
        });
        if (!primary) report.added.marks++;
      }
      for (const [k, r] of pendingRanges) {
        let list = rangeIndex.get(k);
        if (!list) rangeIndex.set(k, (list = []));
        list.push(r);
      }

      // Notes
      const pendingSigs: [string, number][] = [];
      for (const n of s.notes.values()) {
        const existing = noteModel.get(n.guid);
        if (existing) {
          if (parseTs(n.lastModified) > parseTs(existing.lastModified) && !sameNoteText(n, existing)) {
            out.run("UPDATE Note SET Title = ?, Content = ?, LastModified = ? WHERE NoteId = ?",
              [n.title, n.content, n.lastModified, noteId.get(n.guid)!]);
            noteModel.set(n.guid, { ...existing, title: n.title, content: n.content, lastModified: n.lastModified });
            report.updatedNotes++;
          } else {
            report.sharedNotes++;
          }
          continue;
        }
        const sig = noteSignature(n);
        const dup = noteBySig.get(sig);
        if (dup !== undefined) {
          noteId.set(n.guid, dup);
          report.duplicateNotes++;
          continue;
        }
        let um: number | null = null;
        if (n.markGuid) {
          um = markId.get(n.markGuid) ?? null;
          if (um === null && coveredBy.has(n.markGuid)) {
            um = coveredBy.get(n.markGuid)!;
            report.relinkedNotes++;
          }
        }
        const loc = n.loc === null ? null : ensureLoc(n.loc, s);
        const id = noteHasCreated
          ? out.insert(
            "INSERT INTO Note (Guid, UserMarkId, LocationId, Title, Content, LastModified, Created, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?,?,?)",
            [n.guid, um, loc, n.title, n.content, n.lastModified, n.created, n.blockType, n.blockIdentifier])
          : out.insert(
            "INSERT INTO Note (Guid, UserMarkId, LocationId, Title, Content, LastModified, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?,?)",
            [n.guid, um, loc, n.title, n.content, n.lastModified, n.blockType, n.blockIdentifier]);
        noteId.set(n.guid, id);
        noteModel.set(n.guid, n);
        pendingSigs.push([sig, id]);
        if (!primary) report.added.notes++;
      }
      // Identical notes are merged only across devices, never within one device
      for (const [sig, id] of pendingSigs) if (!noteBySig.has(sig)) noteBySig.set(sig, id);

      // Tags
      for (const t of s.tags.values()) {
        const k = tagKey(t);
        if (!tagId.has(k)) {
          tagId.set(k, out.insert("INSERT INTO Tag (Type, Name) VALUES (?,?)", [t.type, t.name]));
          if (!primary && t.type !== 2) report.added.tags++;
        }
      }
      for (const l of s.tagLinks.values()) {
        const tid = tagId.get(l.tag);
        if (tid === undefined) continue;
        const nid = l.noteGuid ? noteId.get(l.noteGuid) ?? null : null;
        const lid = l.loc ? ensureLoc(l.loc, s) : null;
        if (nid === null && lid === null) continue;
        const seen = nid !== null ? `${tid}|n|${nid}` : `${tid}|l|${lid}`;
        if (linkSeen.has(seen)) continue;
        linkSeen.add(seen);
        const pos = nextPos.get(tid) ?? 0;
        nextPos.set(tid, pos + 1);
        out.run("INSERT INTO TagMap (NoteId, LocationId, TagId, Position) VALUES (?,?,?,?)", [nid, nid === null ? lid : null, tid, pos]);
        if (!primary) report.added.tagLinks++;
      }

      // Bookmarks
      let dropped = 0;
      for (const b of s.bookmarks.values()) {
        const k = bookmarkKey(b);
        if (bookmarkSeen.has(k)) continue;
        bookmarkSeen.add(k);
        const pub = ensureLoc(b.pub, s);
        const loc = ensureLoc(b.loc, s);
        let used = slotsUsed.get(pub);
        if (!used) slotsUsed.set(pub, (used = new Set()));
        let slot: number | undefined = b.slot;
        if (used.has(slot)) {
          slot = Array.from({ length: 10 }, (_, i) => i).find((i) => !used!.has(i));
          if (slot === undefined) { dropped++; continue; }
          report.movedBookmarks++;
        }
        used.add(slot);
        out.run("INSERT INTO Bookmark (LocationId, PublicationLocationId, Slot, Title, Snippet, BlockType, BlockIdentifier) VALUES (?,?,?,?,?,?,?)",
          [loc, pub, slot, b.title, b.snippet, b.blockType, b.blockIdentifier]);
        if (!primary) report.added.bookmarks++;
      }
      if (dropped) {
        report.droppedBookmarks += dropped;
        report.warnings.push({ code: "bookmarks-dropped", source: backups[dev].fileName, count: dropped });
      }

      // Input fields
      for (const [k, f] of s.inputs) {
        const loc = ensureLoc(f.loc, s);
        const cur = inputModel.get(k);
        if (cur === undefined) {
          out.run("INSERT INTO InputField (LocationId, TextTag, Value) VALUES (?,?,?)", [loc, f.textTag, f.value]);
          inputModel.set(k, f.value);
          if (!primary) report.added.inputs++;
        } else if (cur !== f.value) {
          const b = base?.inputs.get(inputKey(f.loc, f.textTag))?.value;
          const take = (b !== undefined && cur === b) || (cur.trim() === "" && f.value.trim() !== "");
          if (take) {
            out.run("UPDATE InputField SET Value = ? WHERE LocationId = ? AND TextTag = ?", [f.value, loc, f.textTag]);
            inputModel.set(k, f.value);
            report.updatedInputs++;
          }
        }
      }

      // Playlists
      if (playlists && s.playlists) {
        const r = playlists.add(s.playlists, backups[dev].files, (name) => tagId.get(`2|${name}`), (tid) => {
          const pos = nextPos.get(tid) ?? 0;
          nextPos.set(tid, pos + 1);
          return pos;
        }, (key) => ensureLoc(key, s));
        if (!primary) {
          report.added.playlistItems += r.added;
          report.sharedPlaylistItems += r.shared;
        }
      } else if (s.playlistItems > 0 && (playlists || dev !== tpl)) {
        report.warnings.push({ code: "playlists-not-merged", source: backups[dev].fileName, count: s.playlistItems });
      }
    });

    if (playlists?.missingFiles) report.warnings.push({ code: "media-missing", count: playlists.missingFiles });

    // ---------- 4. Finish and verify ----------
    out.run("UPDATE LastModified SET LastModified = ?", [now.toISOString().replace(/\.\d{3}Z$/, "Z")]);
    out.run("COMMIT");
    const integrity = out.value("PRAGMA integrity_check");
    if (integrity !== "ok") throw new MergeError("integrity", `Integrity check failed: ${integrity}`);
    const fk = out.all("PRAGMA foreign_key_check");
    if (fk.length) throw new MergeError("integrity", `Foreign key check failed (${fk.length} rows)`);
    out.run("PRAGMA foreign_keys = ON");

    report.result = {
      notes: Number(out.value("SELECT count(*) FROM Note")),
      marks: Number(out.value("SELECT count(*) FROM UserMark")),
      tags: Number(out.value("SELECT count(*) FROM Tag WHERE Type != 2")),
      bookmarks: Number(out.value("SELECT count(*) FROM Bookmark")),
      inputs: Number(out.value("SELECT count(*) FROM InputField")),
      playlists: Number(out.value("SELECT count(*) FROM Tag WHERE Type = 2")),
      playlistItems: Number(out.value("SELECT count(*) FROM PlaylistItem")),
    };

    out.close();
    out.raw.exec("VACUUM");
    const dbBytes = out.raw.export();
    const deviceName = opts.deviceName ?? "Merged";
    const fileName = `UserdataBackup_${formatLocalDate(now)}_${deviceName.replace(/[^\p{L}\p{N}-]+/gu, "-")}.jwlibrary`;
    const tplManifest = backups[tpl].manifest;
    const manifest: Manifest = {
      ...tplManifest,
      name: fileName,
      creationDate: formatLocalTimestamp(now),
      userDataBackup: {
        ...tplManifest.userDataBackup,
        deviceName,
        lastModifiedDate: formatLocalTimestamp(now),
        hash: await sha256Hex(dbBytes),
      },
    };
    return { backup: { fileName, manifest, db: dbBytes, files: playlists ? { ...outFiles, ...playlists.files } : { ...backups[tpl].files } }, report };
  } finally {
    for (const db of opened) {
      try { db.close(); db.raw.close(); } catch { /* already closed */ }
    }
  }
}
