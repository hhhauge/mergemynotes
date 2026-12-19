import type { SqlValue } from "sql.js";
import { Db, type Row } from "./db.ts";
import { hasModernPlaylists, loadPlaylists, type Playlists } from "./playlists.ts";

/**
 * A device-independent description of the user data in one database.
 * All references use stable keys (GUID, location key, tag name) instead of
 * row ids, which differ from device to device.
 */

export const LOCATION_COLUMNS = [
  "BookNumber", "ChapterNumber", "DocumentId", "Track", "IssueTagNumber",
  "KeySymbol", "MepsLanguage", "Type", "Title", "Specialty", "Edition",
] as const;

export interface Range { blockType: number; identifier: number; start: number; end: number }

export interface Mark {
  guid: string;
  color: number;
  style: number;
  version: number;
  loc: string;
  ranges: Range[];
}

export interface Note {
  guid: string;
  markGuid: string | null;
  loc: string | null;
  title: string | null;
  content: string | null;
  lastModified: string;
  created: string;
  blockType: number;
  blockIdentifier: number | null;
}

export interface Tag { type: number; name: string }
export interface TagLink { tag: string; noteGuid: string | null; loc: string | null; position: number }

export interface Bookmark {
  loc: string;
  pub: string;
  slot: number;
  title: string;
  snippet: string | null;
  blockType: number;
  blockIdentifier: number | null;
}

export interface Snapshot {
  /** location key -> Location row (without id) */
  locations: Map<string, Row>;
  marks: Map<string, Mark>;
  notes: Map<string, Note>;
  tags: Map<string, Tag>;
  tagLinks: Map<string, TagLink>;
  bookmarks: Map<string, Bookmark>;
  inputs: Map<string, { loc: string; textTag: string; value: string }>;
  /** Playlists, when the format's playlist model is supported (14 and later); otherwise null */
  playlists: Playlists | null;
  /** Number of playlist items in the database, in any format */
  playlistItems: number;
}

export function locationKey(r: Row): string {
  return JSON.stringify([
    r.KeySymbol ?? null, r.IssueTagNumber ?? 0, r.MepsLanguage ?? null, r.DocumentId ?? null,
    r.Track ?? null, r.Type, r.BookNumber ?? null, r.ChapterNumber ?? null, r.Specialty ?? "", r.Edition ?? "",
  ]);
}

export const tagKey = (t: Tag) => `${t.type}|${t.name}`;
export const tagLinkKey = (l: Pick<TagLink, "tag" | "noteGuid" | "loc">) =>
  l.noteGuid !== null ? `${l.tag}|n|${l.noteGuid}` : `${l.tag}|l|${l.loc}`;
export const bookmarkKey = (b: Bookmark) => `${b.pub}|${b.loc}|${b.blockType}|${b.blockIdentifier}`;
export const inputKey = (loc: string, textTag: string) => `${loc}|${textTag}`;
export const noteSignature = (n: Note) =>
  JSON.stringify([n.loc, n.blockType, n.blockIdentifier, n.title ?? "", n.content ?? ""]);

const num = (v: SqlValue) => (v === null ? null : Number(v));
const str = (v: SqlValue) => (v === null ? null : String(v));

export function loadSnapshot(db: Db): Snapshot {
  const locById = new Map<number, string>();
  const locations = new Map<string, Row>();
  for (const r of db.all("SELECT * FROM Location")) {
    const k = locationKey(r);
    locById.set(Number(r.LocationId), k);
    const copy: Row = {};
    for (const c of LOCATION_COLUMNS) copy[c] = r[c];
    locations.set(k, copy);
  }
  const loc = (id: SqlValue) => (id === null ? null : locById.get(Number(id)) ?? null);

  const marks = new Map<string, Mark>();
  const markGuidById = new Map<number, string>();
  for (const r of db.all("SELECT * FROM UserMark")) {
    const guid = String(r.UserMarkGuid);
    markGuidById.set(Number(r.UserMarkId), guid);
    marks.set(guid, {
      guid, color: Number(r.ColorIndex), style: Number(r.StyleIndex), version: Number(r.Version),
      loc: loc(r.LocationId)!, ranges: [],
    });
  }
  for (const r of db.all("SELECT * FROM BlockRange ORDER BY BlockRangeId")) {
    const m = marks.get(markGuidById.get(Number(r.UserMarkId))!);
    m?.ranges.push({
      blockType: Number(r.BlockType), identifier: Number(r.Identifier),
      start: Number(r.StartToken ?? 0), end: Number(r.EndToken ?? 0),
    });
  }

  const notes = new Map<string, Note>();
  const noteGuidById = new Map<number, string>();
  for (const r of db.all("SELECT * FROM Note")) {
    const guid = String(r.Guid);
    noteGuidById.set(Number(r.NoteId), guid);
    notes.set(guid, {
      guid,
      markGuid: r.UserMarkId === null ? null : markGuidById.get(Number(r.UserMarkId)) ?? null,
      loc: loc(r.LocationId), title: str(r.Title), content: str(r.Content),
      // Older formats (before 14) have no Created column: use the last change instead.
      lastModified: String(r.LastModified), created: String(r.Created ?? r.LastModified),
      blockType: Number(r.BlockType), blockIdentifier: num(r.BlockIdentifier),
    });
  }

  const tags = new Map<string, Tag>();
  const tagKeyById = new Map<number, string>();
  for (const r of db.all("SELECT * FROM Tag")) {
    const t = { type: Number(r.Type), name: String(r.Name) };
    tags.set(tagKey(t), t);
    tagKeyById.set(Number(r.TagId), tagKey(t));
  }
  const tagLinks = new Map<string, TagLink>();
  for (const r of db.all("SELECT * FROM TagMap WHERE PlaylistItemId IS NULL ORDER BY TagId, Position")) {
    const l: TagLink = {
      tag: tagKeyById.get(Number(r.TagId))!,
      noteGuid: r.NoteId === null ? null : noteGuidById.get(Number(r.NoteId)) ?? null,
      loc: loc(r.LocationId),
      position: Number(r.Position),
    };
    if (l.noteGuid === null && l.loc === null) continue;
    tagLinks.set(tagLinkKey(l), l);
  }

  const bookmarks = new Map<string, Bookmark>();
  for (const r of db.all("SELECT * FROM Bookmark")) {
    const b: Bookmark = {
      loc: loc(r.LocationId)!, pub: loc(r.PublicationLocationId)!, slot: Number(r.Slot),
      title: String(r.Title), snippet: str(r.Snippet),
      blockType: Number(r.BlockType), blockIdentifier: num(r.BlockIdentifier),
    };
    bookmarks.set(bookmarkKey(b), b);
  }

  const inputs = new Map<string, { loc: string; textTag: string; value: string }>();
  for (const r of db.all("SELECT * FROM InputField")) {
    const l = loc(r.LocationId)!;
    inputs.set(inputKey(l, String(r.TextTag)), { loc: l, textTag: String(r.TextTag), value: String(r.Value) });
  }

  const playlistItems = Number(db.value("SELECT count(*) FROM PlaylistItem") ?? 0);
  const playlists = hasModernPlaylists(db) ? loadPlaylists(db, loc) : null;
  return { locations, marks, notes, tags, tagLinks, bookmarks, inputs, playlists, playlistItems };
}

export const sameMark = (a: Mark, b: Mark) =>
  a.color === b.color && a.style === b.style && JSON.stringify(a.ranges) === JSON.stringify(b.ranges);
export const sameNoteText = (a: Note, b: Note) =>
  (a.title ?? "") === (b.title ?? "") && (a.content ?? "") === (b.content ?? "");
