# MergeMyNotes

An unofficial tool that merges backups (`.jwlibrary`) from several devices into one file,
so notes, highlights, tags and bookmarks end up the same on iPhone, iPad, Mac and Android.
Everything happens locally in the browser. There is no server, and nothing is uploaded.

The app's own text is shown in English or Norwegian, depending on the device language.

## How it merges

| What | Rule |
|---|---|
| Same highlight/note (same GUID) | Kept once |
| Overlapping highlights | The file with the highest priority (top of the list) is used in the overlap; the others are shortened or split. Fully covered ones are removed, and their note is moved to the highlight that covers them |
| Different notes in the same place | Both are kept; identical notes from different devices are merged |
| Same note edited on several devices | The most recently edited version wins |
| Tags | Merged by name |
| Bookmarks | Slot clash → moved to a free slot (max 10 per publication) |
| Input fields | The priority file is used, unless its value is empty |
| With the previous merged file (three-way) | What was deleted on a “synced” device is deleted in the result too. Edited on one device and deleted on another → kept. A device that lacks more than 20% of the previous file counts as not synced and deletes nothing |

Supported backup formats (schema versions): 8, 14 and 16. Files can be mixed: the result uses the
newest format among the inputs, and older data is upgraded to it (missing columns are filled in or
left empty). Other versions are rejected with a message, and no file is produced. A backup more than
30 days older than the newest one triggers a warning, since it may bring back deleted items.
Playlists (format 14 and later) are merged by name. Items are recognised by their content, so an
item on two devices is kept once, and new items are added at the end. Pictures and videos the user
added are shared by hash; a file name that is already taken gets a new name. Playlists from format 8
files cannot be merged (that format stores them differently), and the result warns about it.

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
- `src/ui/`: the web app (PWA). The merge itself runs in a Web Worker. UI strings live in `src/ui/locales/` (English, Spanish, Portuguese, French, German, Norwegian); `src/ui/i18n.ts` picks one from the browser language or the language menu. To add a language, copy `en.ts`, translate it and add it to `LANGUAGES`. The privacy page (`public/privacy.html`) has one section per language.
- `src/sw.ts`: service worker for offline use and Android sharing (Web Share Target).
- `scripts/make-icons.mjs`: renders all app icons and the link preview image (`og-image.png`) from one SVG design (`npm run icons`).
- `tests/`: unit tests with synthetic databases (`tests/fixtures/schema-v*.sql` are empty schemas with no user data).

Real backups must never be committed (`*.jwlibrary` is in `.gitignore`).

See [DEPLOY.md](DEPLOY.md) for how to publish the site.

## Open source

MergeMyNotes is open source under the [MIT licence](LICENSE), so anyone can check that backups never
leave the device. Corrections to the translations are very welcome: each language is one file in
`src/ui/locales/`, and the guide and privacy pages are `public/help.html` and `public/privacy.html`.

MergeMyNotes is an unofficial tool and is not made by or affiliated with the publisher of the study app.
