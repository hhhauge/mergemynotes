/// <reference lib="webworker" />
import initSqlJs, { type SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import { BackupError, readBackup, writeBackup } from "../core/archive.ts";
import { MergeError, mergeBackups, SUPPORTED_SCHEMA_VERSIONS } from "../core/merge.ts";
import type { WorkerRequest, WorkerResponse } from "./protocol.ts";

let sql: Promise<SqlJsStatic> | undefined;
const getSql = () => (sql ??= initSqlJs({ locateFile: () => wasmUrl }));

function errorOf(e: unknown): { code: string; message: string } {
  if (e instanceof BackupError || e instanceof MergeError) return { code: e.code, message: e.message };
  return { code: "unknown", message: e instanceof Error ? e.message : String(e) };
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const reply = (res: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(res, transfer);
  try {
    if (req.type === "inspect") {
      const b = readBackup(req.bytes, req.name);
      const SQL = await getSql();
      const db = new SQL.Database(b.db);
      try {
        const count = (t: string) => {
          try { return Number(db.exec(`SELECT count(*) FROM ${t}`)[0].values[0][0]); } catch { return 0; }
        };
        reply({
          id: req.id, ok: true, type: "inspect",
          info: {
            deviceName: b.manifest.userDataBackup.deviceName,
            created: b.manifest.creationDate,
            schemaVersion: b.manifest.userDataBackup.schemaVersion,
            supported: SUPPORTED_SCHEMA_VERSIONS.includes(b.manifest.userDataBackup.schemaVersion),
            notes: count("Note"),
            marks: count("UserMark"),
          },
        });
      } finally {
        db.close();
      }
    } else if (req.type === "merge") {
      const backups = req.files.map((f) => readBackup(f.bytes, f.name));
      const base = req.base ? readBackup(req.base.bytes, req.base.name) : undefined;
      const { backup, report } = await mergeBackups(await getSql(), backups, { base, deviceName: req.deviceName });
      const bytes = writeBackup(backup);
      reply({ id: req.id, ok: true, type: "merge", fileName: backup.fileName, bytes, report }, [bytes.buffer]);
    }
  } catch (e) {
    reply({ id: req.id, ok: false, error: errorOf(e) });
  }
};
