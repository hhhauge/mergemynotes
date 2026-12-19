import { registerSW } from "virtual:pwa-register";
import type { MergeReport } from "../core/merge.ts";
import { fmt, fmtDate, lang, LANGUAGES, setLang, t, type LangCode } from "./i18n.ts";
import type { BackupInfo, WorkerRequest, WorkerResponse } from "./protocol.ts";
import { loadLastMerge, saveLastMerge, type StoredMerge } from "./storage.ts";
import "./style.css";


// ---------- Talking to the background worker ----------
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let nextId = 1;
const pending = new Map<number, (r: WorkerResponse) => void>();
worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  pending.get(e.data.id)?.(e.data);
  pending.delete(e.data.id);
};
type Req = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;
function call(req: Req): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker.postMessage({ ...req, id });
  });
}

// ---------- State ----------
interface Item { key: number; name: string; bytes: Uint8Array; info?: BackupInfo; error?: string }
const state = {
  items: [] as Item[],
  stored: undefined as StoredMerge | undefined,
  useStored: true,
  baseFile: undefined as { name: string; bytes: Uint8Array } | undefined,
  busy: false,
  error: "",
  notice: "",
  result: undefined as { fileName: string; bytes: Uint8Array; report: MergeReport } | undefined,
  offline: ("serviceWorker" in navigator ? "pending" : "unsupported") as "pending" | "ready" | "error" | "unsupported",
  offlineError: "",
};
let keySeq = 1;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const errText = (code: string) => t.errors[code] ?? t.errors.unknown;

async function addFiles(files: { name: string; bytes: Uint8Array }[]) {
  state.result = undefined;
  state.error = "";
  const added = files.map((f) => ({ key: keySeq++, ...f }) as Item);
  state.items.push(...added);
  render();
  await Promise.all(added.map(async (it) => {
    const r = await call({ type: "inspect", name: it.name, bytes: it.bytes.slice() });
    if (r.ok && r.type === "inspect") it.info = r.info;
    else if (!r.ok) it.error = errText(r.error.code);
    render();
  }));
}

const readFile = async (f: File) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });

async function doMerge() {
  const usable = state.items.filter((i) => i.info?.supported);
  if (usable.length < 1) { state.error = t.needTwo; render(); return; }
  state.busy = true; state.error = ""; state.result = undefined;
  render();
  const base = state.baseFile ?? (state.useStored && state.stored ? { name: state.stored.name, bytes: state.stored.bytes } : undefined);
  const r = await call({
    type: "merge",
    files: usable.map((i) => ({ name: i.info!.deviceName ? `${i.info!.deviceName} (${i.name})` : i.name, bytes: i.bytes.slice() })),
    base: base ? { name: base.name, bytes: base.bytes.slice() } : undefined,
    deviceName: "Merged",
  });
  state.busy = false;
  if (r.ok && r.type === "merge") state.result = { fileName: r.fileName, bytes: r.bytes, report: r.report };
  else if (!r.ok) state.error = `${errText(r.error.code)} (${r.error.message})`;
  render();
  if (state.result) $("#result")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function resultFile(): File {
  const r = state.result!;
  return new File([r.bytes as BlobPart], r.fileName, { type: "application/octet-stream" });
}

async function remember() {
  const r = state.result!;
  state.stored = { name: r.fileName, date: new Date().toISOString(), bytes: r.bytes };
  await saveLastMerge(state.stored);
}

async function download() {
  const url = URL.createObjectURL(resultFile());
  const a = Object.assign(document.createElement("a"), { href: url, download: state.result!.fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  await remember();
}

async function share() {
  try {
    await navigator.share({ files: [resultFile()] });
    await remember();
  } catch (e) {
    if ((e as Error).name !== "AbortError") await download();
  }
}

// ---------- Rendering ----------
function reportHtml(r: MergeReport): string {
  const row = (label: string, n: number) => (n ? `<li><span>${label}</span><b>${fmt(n)}</b></li>` : "");
  const list = (rows: string[]) => {
    const body = rows.join("");
    return body ? `<ul class="stats">${body}</ul>` : `<p class="muted">${t.none}</p>`;
  };
  const totals = list([
    row(t.notes, r.result.notes), row(t.marks, r.result.marks), row(t.tags, r.result.tags),
    row(t.bookmarks, r.result.bookmarks), row(t.inputs, r.result.inputs),
    row(t.playlists, r.result.playlists), row(t.playlistItems, r.result.playlistItems),
  ]);
  const added = list([
    row(t.notes, r.added.notes), row(t.marks, r.added.marks), row(t.tags, r.added.tags),
    row(t.bookmarks, r.added.bookmarks), row(t.inputs, r.added.inputs), row(t.playlistItems, r.added.playlistItems),
  ]);
  const conflicts = list([
    row(t.trimmed, r.trimmedMarks), row(t.covered, r.coveredMarks), row(t.split, r.splitMarks),
    row(t.relinked, r.relinkedNotes), row(t.dupNotes, r.duplicateNotes), row(t.updNotes, r.updatedNotes),
    row(t.updMarks, r.updatedMarks), row(t.moved, r.movedBookmarks),
  ]);
  const d = r.deleted;
  const hasBase = r.sources.some((s) => s.synced !== null);
  const deletions = hasBase ? `<h3>${t.deletions}</h3>${list([
    row(t.notes, d.notes), row(t.marks, d.marks), row(t.tags, d.tags), row(t.bookmarks, d.bookmarks), row(t.inputs, d.inputs),
    row(t.playlistItems, d.playlistItems),
  ])}` : "";
  const warnings = r.warnings.map((w) => `<p class="warn">${esc(t.warn[w.code]?.(w.source ?? "", w.count) ?? w.code)}</p>`).join("");
  return `
    <h3>${t.resultTotals}</h3>${totals}
    <h3>${t.fromOthers}</h3>${added}
    <h3>${t.conflicts}</h3>${conflicts}
    ${deletions}${warnings}
    ${r.sources.some((s) => s.schemaVersion < r.schemaVersion) ? `<p class="muted">${t.upgraded(r.schemaVersion)}</p>` : ""}`;
}

function render() {
  const newestFormat = Math.max(0, ...state.items.flatMap((it) => (it.info?.supported ? [it.info.schemaVersion] : [])));
  const items = state.items.map((it, i) => {
    const meta = it.error ? `<span class="error">${esc(it.error)}</span>`
      : !it.info ? `<span class="muted">${t.reading}</span>`
      : !it.info.supported ? `<span class="error">${esc(t.unsupported(it.info.schemaVersion))}</span>`
      : `<span class="muted">${esc(fmtDate(it.info.created))} · ${t.notesN(it.info.notes)} · ${t.marksN(it.info.marks)}${it.info.schemaVersion < newestFormat ? ` · ${t.olderFormat(it.info.schemaVersion)}` : ""}</span>`;
    const many = state.items.length > 1;
    return `<li class="file${many && i === 0 ? " prioritized" : ""}">
      ${many ? `<span class="rank" title="${t.priorityN(i + 1)}" aria-label="${t.priorityN(i + 1)}">${i + 1}</span>` : ""}
      <div class="file-main">
        <div class="file-title"><b>${esc(it.info?.deviceName || it.name)}</b>${many && i === 0 ? `<span class="badge">${t.primary}</span>` : ""}</div>
        <div class="file-name">${esc(it.name)}</div>
        ${meta}
      </div>
      <div class="file-actions">
        ${many ? `<button class="icon" data-up="${it.key}" title="${t.moveUp}" aria-label="${t.moveUp}" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="icon" data-down="${it.key}" title="${t.moveDown}" aria-label="${t.moveDown}" ${i === state.items.length - 1 ? "disabled" : ""}>↓</button>` : ""}
        <button class="icon" data-remove="${it.key}" title="${t.remove}" aria-label="${t.remove}">✕</button>
      </div>
    </li>`;
  }).join("");

  const baseHtml = state.baseFile
    ? `<p><b>${esc(state.baseFile.name)}</b> <button class="link" id="clear-base">${t.remove}</button></p>`
    : state.stored
      ? `<label class="check"><input type="checkbox" id="use-stored" ${state.useStored ? "checked" : ""}> ${esc(t.useStored(fmtDate(state.stored.date)))}</label>`
      : `<p class="muted">${t.noBase}</p>`;

  const canShare = !!state.result && typeof navigator.canShare === "function" && navigator.canShare({ files: [resultFile()] });

  $("#app").innerHTML = `
    <label class="lang">
      <span aria-hidden="true">🌐</span>
      <select id="lang" aria-label="Language">
        ${LANGUAGES.map((l) => `<option value="${l.code}" ${l.code === lang ? "selected" : ""}>${l.name}</option>`).join("")}
      </select>
    </label>
    <header>
      <img src="icon-192.png" alt="" width="48" height="48">
      <div><h1>MergeMyNotes</h1><p>${t.tagline}</p></div>
    </header>
    <p class="privacy">🔒 ${t.privacy}</p>
    ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ""}

    <section>
      <h2>${t.step1}</h2>
      <p class="muted">${t.step1Help} <a href="help#${lang}">${t.helpLink} →</a></p>
      ${state.items.length > 1 ? `<p class="priority-help">${t.priorityHelp}</p>` : ""}
      <ul class="files">${items}</ul>
      <label class="drop" id="drop">
        <input type="file" id="files" multiple accept=".jwlibrary,application/octet-stream,application/zip" hidden>
        <span class="button secondary">${t.choose}</span>
        <span class="muted">${t.dropHint}</span>
      </label>
    </section>

    <section>
      <h2>${t.step2}</h2>
      <p class="muted">${t.step2Help}</p>
      ${baseHtml}
      ${state.baseFile ? "" : `<label class="button secondary small"><input type="file" id="base" accept=".jwlibrary,application/octet-stream,application/zip" hidden>${t.chooseBase}</label>`}
    </section>

    <section>
      <h2>${t.step3}</h2>
      <button class="button" id="merge" ${state.busy || !state.items.some((i) => i.info?.supported) ? "disabled" : ""}>
        ${state.busy ? `<span class="spinner"></span> ${t.merging}` : t.mergeBtn}
      </button>
      ${state.error ? `<p class="error">${esc(state.error)}</p>` : ""}
    </section>

    ${state.result ? `
    <section id="result" class="result">
      <h2>✓ ${t.resultTitle}</h2>
      <p class="file-name">${esc(state.result.fileName)}</p>
      <div class="actions">
        ${canShare ? `<button class="button" id="share">${t.share}</button>` : ""}
        <button class="button ${canShare ? "secondary" : ""}" id="download">${t.download}</button>
      </div>
      <p class="muted">${t.openHint}</p>
      ${reportHtml(state.result.report)}
      <h3>${t.next}</h3>
      <ol class="steps">${t.nextSteps.map((s) => `<li>${s}</li>`).join("")}</ol>
    </section>` : ""}

    <footer>
      <p class="offline ${state.offline}">${t.offline[state.offline]}${state.offlineError ? ` <span class="muted">(${esc(state.offlineError)})</span>` : ""}</p>
      <p class="muted">${t.install}</p>
      <p class="muted">${t.unofficial} · <a href="help#${lang}">${t.guideLink}</a> · <a href="privacy#${lang}">${t.privacyLink}</a> · <a href="https://github.com/hhhauge/mergemynotes" rel="noopener">${t.sourceLink}</a></p>
    </footer>`;

  // Event handlers
  $<HTMLSelectElement>("#lang").onchange = (e) => {
    setLang((e.target as HTMLSelectElement).value as LangCode, true);
    render();
  };
  $<HTMLInputElement>("#files").onchange = async (e) => {
    const input = e.target as HTMLInputElement;
    const files = await Promise.all([...(input.files ?? [])].map(readFile));
    input.value = "";
    await addFiles(files);
  };
  const drop = $("#drop");
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = async (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    await addFiles(await Promise.all([...(e.dataTransfer?.files ?? [])].map(readFile)));
  };
  const move = (key: number, by: -1 | 1) => {
    const i = state.items.findIndex((it) => it.key === key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= state.items.length) return;
    [state.items[i], state.items[j]] = [state.items[j], state.items[i]];
    state.result = undefined;
    render();
  };
  document.querySelectorAll<HTMLButtonElement>("[data-up]").forEach((b) => (b.onclick = () => move(Number(b.dataset.up), -1)));
  document.querySelectorAll<HTMLButtonElement>("[data-down]").forEach((b) => (b.onclick = () => move(Number(b.dataset.down), 1)));
  document.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((b) => (b.onclick = () => {
    state.items = state.items.filter((it) => it.key !== Number(b.dataset.remove));
    state.result = undefined;
    render();
  }));
  const baseInput = document.querySelector<HTMLInputElement>("#base");
  if (baseInput) baseInput.onchange = async () => {
    const f = baseInput.files?.[0];
    if (f) { state.baseFile = await readFile(f); state.result = undefined; render(); }
  };
  document.querySelector<HTMLButtonElement>("#clear-base")?.addEventListener("click", () => { state.baseFile = undefined; state.result = undefined; render(); });
  document.querySelector<HTMLInputElement>("#use-stored")?.addEventListener("change", (e) => {
    state.useStored = (e.target as HTMLInputElement).checked;
    state.result = undefined;
    render();
  });
  $<HTMLButtonElement>("#merge").onclick = doMerge;
  document.querySelector<HTMLButtonElement>("#download")?.addEventListener("click", download);
  document.querySelector<HTMLButtonElement>("#share")?.addEventListener("click", share);
}

// ---------- Startup ----------
const markOfflineReady = () => { state.offline = "ready"; render(); };
registerSW({
  immediate: true,
  onOfflineReady: markOfflineReady,
  onRegisteredSW: (_url, reg) => {
    if (reg?.active) markOfflineReady();
    else reg?.installing?.addEventListener("statechange", (e) => {
      if ((e.target as ServiceWorker).state === "activated") markOfflineReady();
    });
  },
  onRegisterError: (e) => {
    state.offline = "error";
    state.offlineError = e instanceof Error ? e.message : String(e);
    render();
  },
});
async function loadShared() {
  if (!new URLSearchParams(location.search).has("shared") || !("caches" in window)) return;
  const cache = await caches.open("shared-backups");
  const files: { name: string; bytes: Uint8Array }[] = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    if (!res) continue;
    files.push({ name: decodeURIComponent(res.headers.get("x-file-name") ?? "backup.jwlibrary"), bytes: new Uint8Array(await res.arrayBuffer()) });
    await cache.delete(req);
  }
  history.replaceState(null, "", location.pathname);
  if (files.length) {
    state.notice = t.sharedLoaded(files.length);
    await addFiles(files);
  }
}

render();
loadLastMerge().then((m) => { state.stored = m; render(); });
loadShared();
