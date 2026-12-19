import type { SqlValue } from "sql.js";
import type { Db } from "./db.ts";

/**
 * Playlists (format 14 and later). A playlist is a Tag of type 2; its items are linked through
 * TagMap.PlaylistItemId with a position. Items have no GUID, so they are recognised by their
 * content (the signature). Media the user added (photos, videos, thumbnails) are rows in
 * IndependentMedia with the bytes stored as a file in the backup archive, identified by hash.
 * Format 8 used a different playlist model and is not read here.
 */

export interface Media { hash: string; filePath: string; originalFilename: string; mimeType: string }

export interface Marker {
  label: string;
  start: number;
  duration: number;
  endTransition: number;
  verses: number[];
  paragraphs: [number, number, number][];
}

export interface PlaylistItem {
  label: string;
  startTrim: number | null;
  endTrim: number | null;
  accuracy: number;
  endAction: number;
  /** Hash of the thumbnail media, if any */
  thumbnail: string | null;
  locations: { loc: string; type: number; baseDuration: number | null }[];
  media: { hash: string; duration: number }[];
  markers: Marker[];
}

export interface Playlists {
  /** playlist name -> items in playlist order */
  lists: Map<string, { sig: string; item: PlaylistItem }[]>;
  /** media by hash */
  media: Map<string, Media>;
}

const REQUIRED = [
  "PlaylistItem", "PlaylistItemLocationMap", "PlaylistItemIndependentMediaMap", "PlaylistItemMarker",
  "PlaylistItemMarkerBibleVerseMap", "PlaylistItemMarkerParagraphMap", "IndependentMedia",
];

/** True when the database uses the playlist model handled here (format 14 and later). */
export function hasModernPlaylists(db: Db): boolean {
  const tables = new Set(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
  if (!REQUIRED.every((t) => tables.has(t))) return false;
  const cols = new Set(db.all<{ name: string }>(`PRAGMA table_info("PlaylistItem")`).map((r) => r.name));
  return ["Label", "Accuracy", "EndAction", "ThumbnailFilePath"].every((c) => cols.has(c));
}

const num = (v: SqlValue | undefined) => (v === null || v === undefined ? null : Number(v));

export function playlistSignature(item: PlaylistItem): string {
  return JSON.stringify(item);
}

export const playlistItemKey = (name: string, sig: string) => `${name}\u0000${sig}`;

/** Reads all playlists. `loc` maps a LocationId to the device-independent location key. */
export function loadPlaylists(db: Db, loc: (id: SqlValue) => string | null): Playlists {
  const media = new Map<string, Media>();
  const hashByPath = new Map<string, string>();
  const hashById = new Map<number, string>();
  for (const r of db.all("SELECT * FROM IndependentMedia")) {
    const m: Media = {
      hash: String(r.Hash), filePath: String(r.FilePath),
      originalFilename: String(r.OriginalFilename), mimeType: String(r.MimeType),
    };
    if (!media.has(m.hash)) media.set(m.hash, m);
    hashByPath.set(m.filePath, m.hash);
    hashById.set(Number(r.IndependentMediaId), m.hash);
  }

  const items = new Map<number, PlaylistItem>();
  for (const r of db.all("SELECT * FROM PlaylistItem")) {
    const thumb = r.ThumbnailFilePath === null ? null : hashByPath.get(String(r.ThumbnailFilePath)) ?? null;
    items.set(Number(r.PlaylistItemId), {
      label: String(r.Label), startTrim: num(r.StartTrimOffsetTicks), endTrim: num(r.EndTrimOffsetTicks),
      accuracy: Number(r.Accuracy), endAction: Number(r.EndAction), thumbnail: thumb,
      locations: [], media: [], markers: [],
    });
  }
  for (const r of db.all("SELECT * FROM PlaylistItemLocationMap")) {
    const l = loc(r.LocationId);
    if (l !== null) {
      items.get(Number(r.PlaylistItemId))?.locations.push({
        loc: l, type: Number(r.MajorMultimediaType), baseDuration: num(r.BaseDurationTicks),
      });
    }
  }
  for (const r of db.all("SELECT * FROM PlaylistItemIndependentMediaMap")) {
    const h = hashById.get(Number(r.IndependentMediaId));
    if (h) items.get(Number(r.PlaylistItemId))?.media.push({ hash: h, duration: Number(r.DurationTicks) });
  }
  const markers = new Map<number, Marker>();
  for (const r of db.all("SELECT * FROM PlaylistItemMarker")) {
    const m: Marker = {
      label: String(r.Label), start: Number(r.StartTimeTicks), duration: Number(r.DurationTicks),
      endTransition: Number(r.EndTransitionDurationTicks), verses: [], paragraphs: [],
    };
    markers.set(Number(r.PlaylistItemMarkerId), m);
    items.get(Number(r.PlaylistItemId))?.markers.push(m);
  }
  for (const r of db.all("SELECT * FROM PlaylistItemMarkerBibleVerseMap")) {
    markers.get(Number(r.PlaylistItemMarkerId))?.verses.push(Number(r.VerseId));
  }
  for (const r of db.all("SELECT * FROM PlaylistItemMarkerParagraphMap")) {
    markers.get(Number(r.PlaylistItemMarkerId))?.paragraphs.push(
      [Number(r.MepsDocumentId), Number(r.ParagraphIndex), Number(r.MarkerIndexWithinParagraph)]);
  }
  // Sort the parts so that the signature does not depend on row order
  for (const it of items.values()) {
    it.locations.sort((a, b) => (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : a.type - b.type));
    it.media.sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
    it.markers.sort((a, b) => a.start - b.start);
    for (const m of it.markers) {
      m.verses.sort((a, b) => a - b);
      m.paragraphs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    }
  }

  const lists = new Map<string, { sig: string; item: PlaylistItem }[]>();
  for (const r of db.all("SELECT TagId, Name FROM Tag WHERE Type = 2")) lists.set(String(r.Name), []);
  const rows = db.all(
    `SELECT t.Name, m.PlaylistItemId FROM TagMap m JOIN Tag t ON t.TagId = m.TagId
     WHERE m.PlaylistItemId IS NOT NULL AND t.Type = 2 ORDER BY m.TagId, m.Position`);
  for (const r of rows) {
    const item = items.get(Number(r.PlaylistItemId));
    if (!item) continue;
    lists.get(String(r.Name))?.push({ sig: playlistSignature(item), item });
  }
  return { lists, media };
}

/** Writes playlist items into the result database. */
export class PlaylistWriter {
  private out: Db;
  private mediaId = new Map<string, number>();
  private mediaPath = new Map<string, string>();
  private usedPaths = new Set<string>();
  /** playlist name -> signature -> number of copies already in the result */
  private copies = new Map<string, Map<string, number>>();
  /** Files for the result archive (media only) */
  files: Record<string, Uint8Array> = {};
  missingFiles = 0;

  constructor(out: Db) {
    this.out = out;
  }

  /** Removes all playlist content from the result, keeping the playlist tags. Returns the media paths removed. */
  static clear(out: Db): string[] {
    const paths = out.all("SELECT FilePath FROM IndependentMedia").map((r) => String(r.FilePath));
    out.run("DELETE FROM TagMap WHERE PlaylistItemId IS NOT NULL");
    out.run("DELETE FROM PlaylistItemMarkerBibleVerseMap");
    out.run("DELETE FROM PlaylistItemMarkerParagraphMap");
    out.run("DELETE FROM PlaylistItemMarker");
    out.run("DELETE FROM PlaylistItemLocationMap");
    out.run("DELETE FROM PlaylistItemIndependentMediaMap");
    out.run("DELETE FROM PlaylistItem");
    out.run("DELETE FROM IndependentMedia");
    return paths;
  }

  private ensureMedia(hash: string, src: Playlists, srcFiles: Record<string, Uint8Array>): { id: number; path: string } {
    const have = this.mediaId.get(hash);
    if (have !== undefined) return { id: have, path: this.mediaPath.get(hash)! };
    const m = src.media.get(hash)!;
    let path = m.filePath;
    if (this.usedPaths.has(path)) {
      const dot = path.lastIndexOf(".");
      path = `${crypto.randomUUID().toUpperCase()}${dot > 0 ? path.slice(dot) : ""}`;
    }
    const id = this.out.insert("INSERT INTO IndependentMedia (OriginalFilename, FilePath, MimeType, Hash) VALUES (?,?,?,?)",
      [m.originalFilename, path, m.mimeType, m.hash]);
    const bytes = srcFiles[m.filePath] ?? Object.entries(srcFiles).find(([k]) => k.split("/").pop() === m.filePath)?.[1];
    if (bytes) this.files[path] = bytes;
    else this.missingFiles++;
    this.usedPaths.add(path);
    this.mediaId.set(hash, id);
    this.mediaPath.set(hash, path);
    return { id, path };
  }

  /**
   * Adds one device's playlists. Items already in the result (same playlist, same content) are
   * not added again; a device's own repeated items are kept. Returns how many were added and shared.
   */
  add(
    src: Playlists,
    srcFiles: Record<string, Uint8Array>,
    tagId: (name: string) => number | undefined,
    nextPos: (tid: number) => number,
    ensureLoc: (key: string) => number,
  ): { added: number; shared: number } {
    let added = 0;
    let shared = 0;
    for (const [name, items] of src.lists) {
      const tid = tagId(name);
      if (tid === undefined) continue;
      let have = this.copies.get(name);
      if (!have) this.copies.set(name, (have = new Map()));
      const seen = new Map<string, number>();
      for (const { sig, item } of items) {
        const n = (seen.get(sig) ?? 0) + 1;
        seen.set(sig, n);
        if (n <= (have.get(sig) ?? 0)) { shared++; continue; }
        have.set(sig, n);
        this.insertItem(item, src, srcFiles, tid, nextPos(tid), ensureLoc);
        added++;
      }
    }
    return { added, shared };
  }

  private insertItem(item: PlaylistItem, src: Playlists, srcFiles: Record<string, Uint8Array>, tid: number, pos: number,
    ensureLoc: (key: string) => number) {
    const thumb = item.thumbnail && src.media.has(item.thumbnail) ? this.ensureMedia(item.thumbnail, src, srcFiles).path : null;
    const id = this.out.insert(
      "INSERT INTO PlaylistItem (Label, StartTrimOffsetTicks, EndTrimOffsetTicks, Accuracy, EndAction, ThumbnailFilePath) VALUES (?,?,?,?,?,?)",
      [item.label, item.startTrim, item.endTrim, item.accuracy, item.endAction, thumb]);
    for (const l of item.locations) {
      this.out.run("INSERT INTO PlaylistItemLocationMap (PlaylistItemId, LocationId, MajorMultimediaType, BaseDurationTicks) VALUES (?,?,?,?)",
        [id, ensureLoc(l.loc), l.type, l.baseDuration]);
    }
    for (const m of item.media) {
      if (!src.media.has(m.hash)) continue;
      this.out.run("INSERT INTO PlaylistItemIndependentMediaMap (PlaylistItemId, IndependentMediaId, DurationTicks) VALUES (?,?,?)",
        [id, this.ensureMedia(m.hash, src, srcFiles).id, m.duration]);
    }
    for (const mk of item.markers) {
      const mid = this.out.insert(
        "INSERT INTO PlaylistItemMarker (PlaylistItemId, Label, StartTimeTicks, DurationTicks, EndTransitionDurationTicks) VALUES (?,?,?,?,?)",
        [id, mk.label, mk.start, mk.duration, mk.endTransition]);
      for (const v of mk.verses) this.out.run("INSERT INTO PlaylistItemMarkerBibleVerseMap (PlaylistItemMarkerId, VerseId) VALUES (?,?)", [mid, v]);
      for (const [d, p, i] of mk.paragraphs) {
        this.out.run("INSERT INTO PlaylistItemMarkerParagraphMap (PlaylistItemMarkerId, MepsDocumentId, ParagraphIndex, MarkerIndexWithinParagraph) VALUES (?,?,?,?)",
          [mid, d, p, i]);
      }
    }
    this.out.run("INSERT INTO TagMap (PlaylistItemId, TagId, Position) VALUES (?,?,?)", [id, tid, pos]);
  }
}
