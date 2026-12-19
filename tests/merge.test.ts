import { describe, expect, it } from "vitest";
import { readBackup, sha256Hex, writeBackup } from "../src/core/archive.ts";
import { mergeBackups, MergeError } from "../src/core/merge.ts";
import { subtract } from "../src/core/ranges.ts";
import { chapter, getSql, makeBackup, mark, media, note, open, playlist, playlistItem, rows } from "./helpers.ts";

const merge = async (...args: Parameters<typeof mergeBackups> extends [unknown, ...infer R] ? R : never) =>
  mergeBackups(await getSql(), ...args);

describe("subtract", () => {
  it("handles edges and holes", () => {
    expect(subtract([[0, 10]], [[3, 5]])).toEqual([[0, 2], [6, 10]]);
    expect(subtract([[0, 10]], [[0, 10]])).toEqual([]);
    expect(subtract([[0, 10]], [[8, 20], [-5, 1]])).toEqual([[2, 7]]);
    expect(subtract([[0, 3]], [[5, 6]])).toEqual([[0, 3]]);
  });
});

describe("mergeBackups", () => {
  it("unions data and maps locations by content, not id", async () => {
    const a = await makeBackup("iPad", (db) => {
      chapter(db, 1, 5);
      mark(db, 1, "MA", 1, 3, 0, 4);
      note(db, 1, "NA", 1, 3, "from iPad", { mark: 1 });
    });
    const b = await makeBackup("iPhone", (db) => {
      chapter(db, 7, 6);
      chapter(db, 8, 5);
      mark(db, 4, "MB", 8, 9, 0, 2);
      note(db, 9, "NB", 8, 9, "from iPhone", { mark: 4 });
      note(db, 10, "NC", 7, null, "chapter 6 note");
    });
    const { backup, report } = await merge([a, b]);
    const db = await open(backup);
    expect(rows(db, "SELECT count(*) n FROM Location")[0].n).toBe(2);
    expect(rows(db, "SELECT count(*) n FROM UserMark")[0].n).toBe(2);
    const nb = rows(db, "SELECT l.ChapterNumber, u.UserMarkGuid FROM Note n JOIN Location l USING(LocationId) LEFT JOIN UserMark u USING(UserMarkId) WHERE n.Guid='NB'")[0];
    expect(nb).toEqual({ ChapterNumber: 5, UserMarkGuid: "MB" });
    expect(report.added).toMatchObject({ notes: 2, marks: 1 });
    expect(report.result.notes).toBe(3);
  });

  it("keeps a shared highlight once, with the primary's colour", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); mark(db, 1, "M", 1, 3, 0, 4, 1); });
    const b = await makeBackup("B", (db) => { chapter(db, 1, 5); mark(db, 1, "M", 1, 3, 0, 4, 3); });
    const { backup, report } = await merge([a, b]);
    expect(rows(await open(backup), "SELECT ColorIndex FROM UserMark")).toEqual([{ ColorIndex: 1 }]);
    expect(report.sharedMarks).toBe(1);
  });

  it("trims and splits overlapping highlights so the primary wins in the overlap", async () => {
    const a = await makeBackup("A", (db) => {
      chapter(db, 1, 5);
      mark(db, 1, "A1", 1, 3, 0, 5);
      mark(db, 2, "A2", 1, 4, 4, 6);
    });
    const b = await makeBackup("B", (db) => {
      chapter(db, 1, 5);
      mark(db, 1, "B1", 1, 3, 3, 10, 2);
      mark(db, 2, "B2", 1, 4, 0, 10, 2);
    });
    const { backup, report } = await merge([a, b]);
    const r = rows(await open(backup),
      "SELECT u.UserMarkGuid g, b.Identifier v, b.StartToken s, b.EndToken e FROM UserMark u JOIN BlockRange b USING(UserMarkId) WHERE u.ColorIndex=2 ORDER BY v, s");
    expect(r.map((x) => [x.v, x.s, x.e])).toEqual([[3, 6, 10], [4, 0, 3], [4, 7, 10]]);
    expect(r[0].g).toBe("B1");
    expect(report.trimmedMarks).toBe(2);
    expect(report.splitMarks).toBe(1);
  });

  it("drops a fully covered highlight and moves its note to the covering one", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); mark(db, 1, "A1", 1, 3, 0, 10); });
    const b = await makeBackup("B", (db) => {
      chapter(db, 1, 5);
      mark(db, 1, "B1", 1, 3, 2, 4);
      note(db, 1, "NB", 1, 3, "my note", { mark: 1 });
    });
    const { backup, report } = await merge([a, b]);
    const db = await open(backup);
    expect(rows(db, "SELECT count(*) n FROM UserMark")[0].n).toBe(1);
    expect(rows(db, "SELECT u.UserMarkGuid g FROM Note JOIN UserMark u USING(UserMarkId)")).toEqual([{ g: "A1" }]);
    expect(report.coveredMarks).toBe(1);
    expect(report.relinkedNotes).toBe(1);
  });

  it("keeps the most recently edited version of a shared note", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); note(db, 1, "N", 1, 3, "old", { modified: "2026-01-01T10:00:00+0100" }); });
    const b = await makeBackup("B", (db) => { chapter(db, 1, 5); note(db, 1, "N", 1, 3, "new", { modified: "2026-01-01T09:30:00Z" }); });
    const { backup, report } = await merge([a, b]);
    expect(rows(await open(backup), "SELECT Content FROM Note")).toEqual([{ Content: "new" }]);
    expect(report.updatedNotes).toBe(1);
  });

  it("keeps different notes on the same verse and merges identical ones", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); note(db, 1, "N1", 1, 3, "one"); note(db, 2, "N2", 1, 3, "same"); });
    const b = await makeBackup("B", (db) => { chapter(db, 1, 5); note(db, 1, "N3", 1, 3, "two"); note(db, 2, "N4", 1, 3, "same"); });
    const { backup, report } = await merge([a, b]);
    expect(rows(await open(backup), "SELECT Content FROM Note ORDER BY Content").map((r) => r.Content)).toEqual(["one", "same", "two"]);
    expect(report.duplicateNotes).toBe(1);
  });

  it("merges tags by name with unique positions", async () => {
    const a = await makeBackup("A", (db) => {
      chapter(db, 1, 5);
      note(db, 1, "N1", 1, 3, "a");
      db.run("INSERT INTO Tag (TagId, Type, Name) VALUES (5, 1, 'Bønn')");
      db.run("INSERT INTO TagMap (NoteId, TagId, Position) VALUES (1, 5, 0)");
    });
    const b = await makeBackup("B", (db) => {
      chapter(db, 1, 5);
      note(db, 1, "N2", 1, 4, "b");
      db.run("INSERT INTO Tag (TagId, Type, Name) VALUES (2, 1, 'Tro')");
      db.run("INSERT INTO Tag (TagId, Type, Name) VALUES (3, 1, 'Bønn')");
      db.run("INSERT INTO TagMap (NoteId, TagId, Position) VALUES (1, 3, 0)");
      db.run("INSERT INTO TagMap (NoteId, TagId, Position) VALUES (1, 2, 0)");
    });
    const { backup } = await merge([a, b]);
    const r = rows(await open(backup), "SELECT t.Name, n.Guid, m.Position FROM TagMap m JOIN Tag t USING(TagId) JOIN Note n USING(NoteId) ORDER BY t.Name, m.Position");
    expect(r).toEqual([
      { Name: "Bønn", Guid: "N1", Position: 0 },
      { Name: "Bønn", Guid: "N2", Position: 1 },
      { Name: "Tro", Guid: "N2", Position: 0 },
    ]);
  });

  it("moves a bookmark to a free slot when the slot is taken", async () => {
    const bm = (db: import("sql.js").Database, loc: number, slot: number, verse: number) =>
      db.run("INSERT INTO Bookmark (LocationId, PublicationLocationId, Slot, Title, BlockType, BlockIdentifier) VALUES (?, 9, ?, 't', 2, ?)", [loc, slot, verse]);
    const pub = (db: import("sql.js").Database) => db.run("INSERT INTO Location (LocationId, KeySymbol, MepsLanguage, Type) VALUES (9, 'nwtsty', 2, 1)");
    const a = await makeBackup("A", (db) => { pub(db); chapter(db, 1, 5); bm(db, 1, 0, 1); });
    const b = await makeBackup("B", (db) => { pub(db); chapter(db, 1, 5); bm(db, 1, 0, 2); });
    const { backup, report } = await merge([a, b]);
    expect(rows(await open(backup), "SELECT Slot, BlockIdentifier FROM Bookmark ORDER BY Slot")).toEqual([
      { Slot: 0, BlockIdentifier: 1 }, { Slot: 1, BlockIdentifier: 2 },
    ]);
    expect(report.movedBookmarks).toBe(1);
  });

  describe("with the previous merged file (three-way)", () => {
    const baseFill = (db: import("sql.js").Database) => {
      chapter(db, 1, 5);
      for (let i = 1; i <= 10; i++) note(db, i, `N${i}`, 1, i, `note ${i}`);
      mark(db, 1, "M1", 1, 1, 0, 3);
    };

    it("applies deletions made on a synced device", async () => {
      const base = await makeBackup("base", baseFill);
      const a = await makeBackup("A", (db) => { baseFill(db); db.run("DELETE FROM Note WHERE Guid='N1'"); db.run("DELETE FROM BlockRange"); db.run("DELETE FROM UserMark"); });
      const b = await makeBackup("B", (db) => { baseFill(db); note(db, 11, "N11", 1, 11, "new on B"); });
      const { backup, report } = await merge([a, b], { base });
      const db = await open(backup);
      const guids = rows(db, "SELECT Guid FROM Note").map((r) => r.Guid);
      expect(guids).not.toContain("N1");
      expect(guids).toContain("N11");
      expect(rows(db, "SELECT count(*) n FROM UserMark")[0].n).toBe(0);
      expect(report.deleted).toMatchObject({ notes: 1, marks: 1 });
      expect(report.sources.map((s) => s.synced)).toEqual([true, true]);
    });

    it("keeps a note that was deleted on one device but edited on another", async () => {
      const base = await makeBackup("base", baseFill);
      const a = await makeBackup("A", (db) => { baseFill(db); db.run("DELETE FROM Note WHERE Guid='N1'"); });
      const b = await makeBackup("B", (db) => { baseFill(db); db.run("UPDATE Note SET Content='edited', LastModified='2026-02-01T00:00:00Z' WHERE Guid='N1'"); });
      const { backup, report } = await merge([a, b], { base });
      expect(rows(await open(backup), "SELECT Content FROM Note WHERE Guid='N1'")).toEqual([{ Content: "edited" }]);
      expect(report.deleted.notes).toBe(0);
    });

    it("takes a highlight colour change over the unchanged copy", async () => {
      const base = await makeBackup("base", baseFill);
      const a = await makeBackup("A", baseFill);
      const b = await makeBackup("B", (db) => { baseFill(db); db.run("UPDATE UserMark SET ColorIndex=4"); });
      const { backup, report } = await merge([a, b], { base });
      expect(rows(await open(backup), "SELECT ColorIndex FROM UserMark")).toEqual([{ ColorIndex: 4 }]);
      expect(report.updatedMarks).toBe(1);
    });

    it("does not delete anything because of a device that never got the merged file", async () => {
      const base = await makeBackup("base", baseFill);
      const a = await makeBackup("A", baseFill);
      const fresh = await makeBackup("Mac", (db) => { chapter(db, 1, 5); note(db, 1, "X", 1, 1, "only on Mac"); });
      const { backup, report } = await merge([a, fresh], { base });
      expect(rows(await open(backup), "SELECT count(*) n FROM Note")[0].n).toBe(11);
      expect(report.sources.map((s) => s.synced)).toEqual([true, false]);
      expect(report.warnings).toContainEqual({ code: "not-synced-with-base", source: "Mac.jwlibrary" });
    });
  });

  it("round-trips through the archive with a correct hash", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); note(db, 1, "N", 1, 3, "x"); });
    const { backup } = await merge([a, a], { now: new Date("2026-12-19T12:00:00Z") });
    const again = readBackup(writeBackup(backup), backup.fileName);
    expect(again.manifest.userDataBackup.hash).toBe(await sha256Hex(again.db));
    expect(again.manifest.name).toMatch(/^UserdataBackup_2026-12-19_Merged\.jwlibrary$/);
    expect(again.manifest.userDataBackup.schemaVersion).toBe(16);
  });

  it("refuses unknown schema versions", async () => {
    const a = await makeBackup("A", () => {});
    a.manifest.userDataBackup.schemaVersion = 17;
    await expect(merge([a])).rejects.toBeInstanceOf(MergeError);
  });
});

describe("notes within one device", () => {
  it("never merges a device's own identical notes", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); note(db, 1, "N1", 1, 3, "same"); note(db, 2, "N2", 1, 3, "same"); });
    const b = await makeBackup("B", (db) => { chapter(db, 1, 5); note(db, 1, "N3", 1, 3, "same"); });
    const { backup, report } = await merge([a, b]);
    expect(rows(await open(backup), "SELECT count(*) n FROM Note")[0].n).toBe(2);
    expect(report.duplicateNotes).toBe(1);
  });
});

describe("older backup formats", () => {
  it("upgrades format 8 and 14 data into a format 16 result", async () => {
    const v16 = await makeBackup("New", (db) => { chapter(db, 1, 5); mark(db, 1, "M", 1, 3, 0, 4, 1); });
    const v14 = await makeBackup("Mid", (db) => { chapter(db, 3, 6); note(db, 1, "N14", 3, 2, "from 14"); }, { schema: 14 });
    const v8 = await makeBackup("Old", (db) => {
      chapter(db, 2, 5);
      mark(db, 1, "M8", 2, 9, 0, 2);
      note(db, 1, "N8", 2, 9, "from 8", { mark: 1, modified: "2021-05-01T10:00:00+02:00" });
    }, { schema: 8 });
    const { backup, report } = await merge([v8, v14, v16]);
    expect(report.schemaVersion).toBe(16);
    expect(backup.manifest.userDataBackup).toMatchObject({ schemaVersion: 16, databaseName: "userData.db" });
    expect(report.sources.map((s) => s.schemaVersion)).toEqual([8, 14, 16]);
    const db = await open(backup);
    expect(rows(db, "SELECT Guid, Created FROM Note ORDER BY Guid")).toEqual([
      { Guid: "N14", Created: "2026-01-01T00:00:00Z" },
      { Guid: "N8", Created: "2021-05-01T10:00:00+02:00" },
    ]);
    expect(rows(db, "SELECT count(*) n FROM Location")[0].n).toBe(2);
    expect(rows(db, "SELECT count(*) n FROM UserMark")[0].n).toBe(2);
  });

  it("keeps the older format when no newer file is given, and still honours priority", async () => {
    const a = await makeBackup("A", (db) => { chapter(db, 1, 5); mark(db, 1, "M", 1, 3, 0, 4, 2); }, { schema: 8 });
    const b = await makeBackup("B", (db) => { chapter(db, 1, 5); mark(db, 1, "M", 1, 3, 0, 4, 5); }, { schema: 14 });
    const { backup } = await merge([a, b]);
    expect(backup.manifest.userDataBackup.schemaVersion).toBe(14);
    expect(rows(await open(backup), "SELECT ColorIndex FROM UserMark")).toEqual([{ ColorIndex: 2 }]);

    const c = await makeBackup("C", (db) => { chapter(db, 1, 5); }, { schema: 8 });
    const only8 = await merge([a, c]);
    expect(only8.backup.manifest.userDataBackup).toMatchObject({ schemaVersion: 8, databaseName: "user_data.db" });
    expect(rows(await open(only8.backup), "SELECT count(*) n FROM UserMark")[0].n).toBe(1);
  });

  it("warns when one backup is much older than the others", async () => {
    const fresh = await makeBackup("Fresh", () => {}, { modified: "2026-12-01T00:00:00+0100" });
    const old = await makeBackup("Old", () => {}, { schema: 8, modified: "2021-09-26T18:40:55+02:00" });
    const { report } = await merge([fresh, old]);
    expect(report.warnings).toEqual([{ code: "old-backup", source: "Old.jwlibrary" }]);
  });
});

describe("playlists", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);

  it("merges playlists by name, keeps shared items once and appends new ones", async () => {
    const a = await makeBackup("A", (db) => {
      chapter(db, 1, 5);
      playlist(db, 10, "Meeting");
      media(db, 1, "photo1.jpg", "H1");
      playlistItem(db, 1, 10, 0, "Photo", { media: 1, thumb: "photo1.jpg" });
      playlistItem(db, 2, 10, 1, "Video", { loc: 1, marker: { start: 0, verse: 40005003 } });
    }, { files: { "photo1.jpg": bytes("one") } });
    const b = await makeBackup("B", (db) => {
      chapter(db, 7, 5);
      playlist(db, 3, "Meeting");
      playlist(db, 4, "Family study");
      media(db, 5, "photo1.jpg", "H2"); // same file name, different content
      media(db, 6, "shared.jpg", "H1"); // same content as A's photo1.jpg
      playlistItem(db, 1, 3, 0, "Video", { loc: 7, marker: { start: 0, verse: 40005003 } }); // same as A's item 2
      playlistItem(db, 2, 3, 1, "Other photo", { media: 5 });
      playlistItem(db, 3, 4, 0, "Photo", { media: 6, thumb: "shared.jpg" });
    }, { files: { "photo1.jpg": bytes("two"), "shared.jpg": bytes("one") } });

    const { backup, report } = await merge([a, b]);
    const db = await open(backup);
    const lists = rows(db, `SELECT t.Name, i.Label, m.Position FROM TagMap m JOIN Tag t USING(TagId) JOIN PlaylistItem i USING(PlaylistItemId)
      ORDER BY t.Name, m.Position`);
    expect(lists).toEqual([
      { Name: "Family study", Label: "Photo", Position: 0 },
      { Name: "Meeting", Label: "Photo", Position: 0 },
      { Name: "Meeting", Label: "Video", Position: 1 },
      { Name: "Meeting", Label: "Other photo", Position: 2 },
    ]);
    expect(report.result).toMatchObject({ playlists: 2, playlistItems: 4 });
    expect(report.added.playlistItems).toBe(2);
    expect(report.sharedPlaylistItems).toBe(1);
    expect(report.warnings).toEqual([]);

    // Media: H1 stored once, H2 renamed because the file name was taken
    const files = rows(db, "SELECT FilePath, Hash FROM IndependentMedia ORDER BY Hash");
    expect(files.map((f) => f.Hash)).toEqual(["H1", "H2"]);
    expect(files[0].FilePath).toBe("photo1.jpg");
    expect(files[1].FilePath).not.toBe("photo1.jpg");
    expect(new TextDecoder().decode(backup.files["photo1.jpg"])).toBe("one");
    expect(new TextDecoder().decode(backup.files[String(files[1].FilePath)])).toBe("two");
    expect(Object.keys(backup.files)).not.toContain("shared.jpg");
    // The thumbnail of B's item points to the shared file
    expect(rows(db, "SELECT DISTINCT ThumbnailFilePath p FROM PlaylistItem WHERE ThumbnailFilePath IS NOT NULL")).toEqual([{ p: "photo1.jpg" }]);
    // The marker and its verse came along once
    expect(rows(db, "SELECT count(*) n FROM PlaylistItemMarkerBibleVerseMap")[0].n).toBe(1);
    expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
  });

  it("applies playlist deletions from the previous merge", async () => {
    const make = (name: string, labels: string[], playlists = ["P"]) => makeBackup(name, (db) => {
      playlists.forEach((p, i) => playlist(db, i + 1, p));
      labels.forEach((l, i) => playlistItem(db, i + 1, 1, i, l));
    });
    const base = await make("Base", ["one", "two"], ["P", "Old"]);
    const ipad = await make("iPad", ["one"]); // removed "two" and the playlist "Old"
    const iphone = await make("iPhone", ["one", "two", "three"], ["P", "Old"]); // added "three"
    const { backup, report } = await merge([ipad, iphone], { base });
    const db = await open(backup);
    expect(rows(db, "SELECT Label FROM PlaylistItem ORDER BY Label").map((r) => r.Label)).toEqual(["one", "three"]);
    expect(rows(db, "SELECT Name FROM Tag WHERE Type = 2").map((r) => r.Name)).toEqual(["P"]);
    expect(report.deleted.playlistItems).toBe(1);
  });

  it("warns that playlists from format 8 files cannot be merged", async () => {
    const v16 = await makeBackup("New", (db) => { playlist(db, 1, "P"); playlistItem(db, 1, 1, 0, "x"); });
    const v8 = await makeBackup("Old", (db) => {
      db.run("INSERT INTO Tag (TagId, Type, Name) VALUES (1, 2, 'Old list')");
      db.run("INSERT INTO PlaylistItem (PlaylistItemId, Label, AccuracyStatement, EndAction, PlaylistMediaId) VALUES (1, 'old', 0, 0, 1)");
    }, { schema: 8 });
    const { backup, report } = await merge([v16, v8]);
    expect(report.warnings).toContainEqual({ code: "playlists-not-merged", source: "Old.jwlibrary", count: 1 });
    expect(rows(await open(backup), "SELECT Label FROM PlaylistItem")).toEqual([{ Label: "x" }]);
  });
});
