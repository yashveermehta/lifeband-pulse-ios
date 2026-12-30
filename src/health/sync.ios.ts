// iOS stub for Health Connect sync. On iOS, Pulse syncs directly from Life Band over CoreBluetooth.
import type { Store } from "@/data/store";
import type { ReadType } from "@/health/connect";

export const IMPORT_VERSION = 13;
export const READ_LEAD_S = 86_400;
export const DEFAULT_HISTORY_DAYS = 180;
export const HISTORY_DAYS_WITHOUT_PERMISSION = 30;
export const BACKGROUND_REFUSED = "background_read_refused";
export const RATE_LIMITED = "health_connect_rate_limited";
export const FULL_READ_WAITS = "full_read_waits_for_app";
export const READ_CONCURRENCY = 4;

export type SyncOptions = {
  timeZone: string;
  today?: string;
  days?: number;
  background?: boolean;
  onProgress?: (step: string, done: number, total: number) => void;
  signal?: AbortSignal;
};

export type SyncResult = {
  changedDays: string[];
  records: number;
  warnings: string[];
  full: boolean;
  firstDay: string | null;
  lastError: string | null;
  mode: "incremental" | "full" | "skipped";
  reason: string | null;
};

export async function forgetChanges(_store?: Store): Promise<void> {}

export function windowPlan(_a: {
  today: string;
  firstDay: string | null;
  lastSyncTs: number | null;
  days: number;
  history: boolean;
  importVersion: number | null;
  background?: boolean;
}): { mode: "full" | "incremental" | "changes"; from: string; to: string; reason: string | null } {
  return { mode: "changes", from: _a.today, to: _a.today, reason: null };
}

export function fullReason(_a: Parameters<typeof windowPlan>[0]): string | null {
  return null;
}

export async function dayOfStoredRecords(_store: Store, _ids: readonly string[]): Promise<string | null> {
  return null;
}

export async function syncHealthConnect(_store: Store, _opts: SyncOptions): Promise<SyncResult> {
  return {
    changedDays: [],
    records: 0,
    warnings: [],
    full: false,
    firstDay: null,
    lastError: null,
    mode: "skipped",
    reason: "ios_lifeband_only",
  };
}

export type HealthConnectDescription = {
  type: ReadType;
  count: number;
  origins: string[];
  latest: string | null;
  error?: string;
};

export async function describeHealthConnect(_days = 7, _now = new Date()): Promise<HealthConnectDescription[]> {
  return [];
}
