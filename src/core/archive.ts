import { unzipSync, zipSync } from "fflate";

export interface Manifest {
  name: string;
  creationDate: string;
  version: number;
  type: number;
  userDataBackup: {
    lastModifiedDate: string;
    deviceName: string;
    databaseName: string;
    hash: string;
    schemaVersion: number;
  };
  [key: string]: unknown;
}

/** En utpakket sikkerhetskopi: manifest, databasen og eventuelle andre filer (miniatyrbilder, media). */
export interface Backup {
  fileName: string;
  manifest: Manifest;
  db: Uint8Array;
  /** Alle andre filer i arkivet, unntatt manifest.json og databasen. */
  files: Record<string, Uint8Array>;
}

export type BackupErrorCode = "not-zip" | "no-manifest" | "bad-manifest" | "no-database";

export class BackupError extends Error {
  code: BackupErrorCode;
  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function readBackup(bytes: Uint8Array, fileName = "backup.jwlibrary"): Backup {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new BackupError("not-zip", `${fileName}: not a valid backup file (not a zip archive)`);
  }
  const rawManifest = entries["manifest.json"];
  if (!rawManifest) throw new BackupError("no-manifest", `${fileName}: manifest.json is missing`);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(rawManifest));
  } catch {
    throw new BackupError("bad-manifest", `${fileName}: manifest.json could not be read`);
  }
  const dbName = manifest?.userDataBackup?.databaseName;
  if (!dbName || !entries[dbName]) throw new BackupError("no-database", `${fileName}: the database is missing`);
  const files: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(entries)) {
    if (name === "manifest.json" || name === dbName || name.endsWith("/")) continue;
    files[name] = data;
  }
  return { fileName, manifest, db: entries[dbName], files };
}

export function writeBackup(backup: Backup): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    "manifest.json": new TextEncoder().encode(JSON.stringify(backup.manifest)),
    [backup.manifest.userDataBackup.databaseName]: backup.db,
    ...backup.files,
  };
  return zipSync(entries, { level: 6 });
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lokal tid i formatet appen bruker, f.eks. 2026-12-19T13:22:26+0100 */
export function formatLocalTimestamp(d: Date): string {
  const p = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${sign}${p(Math.trunc(off / 60))}${p(off % 60)}`
  );
}

export function formatLocalDate(d: Date): string {
  return formatLocalTimestamp(d).slice(0, 10);
}
