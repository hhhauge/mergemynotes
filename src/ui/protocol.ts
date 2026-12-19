import type { MergeReport } from "../core/merge.ts";

export interface BackupInfo {
  deviceName: string;
  created: string;
  schemaVersion: number;
  supported: boolean;
  notes: number;
  marks: number;
}

export type WorkerRequest =
  | { id: number; type: "inspect"; name: string; bytes: Uint8Array }
  | { id: number; type: "merge"; files: { name: string; bytes: Uint8Array }[]; base?: { name: string; bytes: Uint8Array }; deviceName: string };

export type WorkerResponse =
  | { id: number; ok: true; type: "inspect"; info: BackupInfo }
  | { id: number; ok: true; type: "merge"; fileName: string; bytes: Uint8Array; report: MergeReport }
  | { id: number; ok: false; error: { code: string; message: string } };
