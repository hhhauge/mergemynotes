# MergeMyNotes

An unofficial tool that merges backups (`.jwlibrary`) from several devices into one file,
so notes, highlights, tags and bookmarks end up the same on iPhone, iPad, Mac and Android.
Everything happens locally in the browser. There is no server, and nothing is uploaded.

The app's own text is shown in English or Norwegian, depending on the device language.

## How it merges

| What | Rule |
|---|---|
| Same highlight/note (same GUID) | Kept once |
| Overlapping highlights | The first file in the list wins in the overlap; the others are shortened or split. Fully covered ones are removed, and their note is moved to the highlight that covers them |
| Different notes in the same place | Both are kept; identical notes from different devices are merged |
| Same note edited on several devices | The most recently edited version wins |
| Tags | Merged by name |
| Bookmarks | Slot clash → moved to a free slot (max 10 per publication) |
| Input fields | The first file wins, unless its value is empty |
| With the previous merged file (three-way) | What was deleted on a “synced” device is deleted in the result too. Edited on one device and deleted on another → kept. A device that lacks more than 20% of the previous file counts as not synced and deletes nothing |

Only schema version 16 is supported. Other versions are rejected with a message, and no file is produced.
Playlists are currently taken from the first file only.

## Development

```bash
npm install
npm test            # unit tests
npm run dev         # web app in development mode
npm run build       # build into dist/ (static, can go on any web server)
npm run merge -- [--base previous.jwlibrary] out.jwlibrary primary.jwlibrary other.jwlibrary
```

## Layout

- `src/core/`: the merge core (TypeScript, sql.js + fflate). Used by the web app, the CLI and later the native apps.
- `src/ui/`: the web app (PWA). The merge itself runs in a Web Worker. UI strings live in `src/ui/i18n.ts`.
- `src/sw.ts`: service worker for offline use and Android sharing (Web Share Target).
- `tests/`: unit tests with synthetic databases (`tests/fixtures/schema-v16.sql` is an empty schema with no user data).

Real backups must never be committed (`*.jwlibrary` is in `.gitignore`).

See [DEPLOY.md](DEPLOY.md) for how to publish the site.
