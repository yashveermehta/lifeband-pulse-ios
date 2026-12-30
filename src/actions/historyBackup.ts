// Full history backup and restore ("Your data" › Backup & restore).
// Exports every Store table (metrics, sleep, workouts, HR/steps/HRV samples, daily values, health records, blood
// pressure, journal, logged entries, recorded workouts, coach memories, and profile minus local photo URI) as one
// portable JSON file, and merges ("embeds") an exported history back into the Store before rescoring.
import type { CoachMemoryRow, JournalTagRow, LoggedEntryRow, Store } from "@/data/store";
import { emptyMetrics, type BloodPressureReading, type DailyValue, type Exercise, type HealthRecord, type JournalEntry, type Metrics, type Profile, type Segment, type Session } from "@/data/types";
import { i18n } from "@/i18n/config";
import type { RecordedWorkout, WorkoutSample } from "@/live/workout";
import { localDay } from "@/lib/time";
import { slice } from "@/lib/yield";
import { todayOf, type QueryCtx } from "@/queries/common";
import type { ActionResult } from "./journal";

export const BACKUP_FORMAT = "pulse-backup" as const;
export const BACKUP_VERSION = 1;

const DAY_S = 86_400;
const CHUNK_DAYS = 7;
const SAMPLE_BATCH = 5_000;
const ROW_BATCH = 200;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export type PulseBackup = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
  timeZone: string;
  profile: Omit<Profile, "photo"> | null;
  metrics: Metrics[];
  sessions: Session[];
  segments: Segment[];
  exercises: Exercise[];
  dailyValues: DailyValue[];
  healthRecords: HealthRecord[];
  bloodPressure: BloodPressureReading[];
  /** Compact [ts, bpm] tuples. */
  hr: [number, number][];
  /** Compact [ts, v] tuples. */
  steps: [number, number][];
  /** Compact [ts, ms] tuples. */
  hrv: [number, number][];
  journalTags: JournalTagRow[];
  journal: JournalEntry[];
  loggedEntries: LoggedEntryRow[];
  workouts: { session: RecordedWorkout; samples: WorkoutSample[] }[];
  coachMemories: CoachMemoryRow[];
};

export type ImportSummary = {
  days: number;
  sleepSessions: number;
  workouts: number;
  journalEntries: number;
};

const dayToUtcSec = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);

async function sampleBounds(
  store: Store,
  metrics: Metrics[],
  sessions: Session[],
  exercises: Exercise[],
  today: string,
): Promise<{ lo: number; hi: number } | null> {
  const hr = await store.hrBounds();
  let lo = hr?.first ?? Infinity;
  let hi = hr?.last ?? -Infinity;
  for (const m of metrics) {
    if (!ISO_DAY.test(m.day)) continue;
    const t = dayToUtcSec(m.day);
    if (t - DAY_S < lo) lo = t - DAY_S;
    if (t + 2 * DAY_S > hi) hi = t + 2 * DAY_S;
  }
  for (const s of sessions) {
    if (s.startTs < lo) lo = s.startTs;
    if (s.endTs > hi) hi = s.endTs;
  }
  for (const e of exercises) {
    if (e.startTs < lo) lo = e.startTs;
    if (e.endTs > hi) hi = e.endTs;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const todayHi = dayToUtcSec(today) + 2 * DAY_S;
  return { lo, hi: Math.max(hi, todayHi) };
}

/** Collects all raw data, journal, logs, workouts, and profile from the Store into a portable PulseBackup object. */
export async function exportBackupData(ctx: QueryCtx): Promise<PulseBackup> {
  const { store, timeZone, now } = ctx;
  const today = todayOf(ctx);
  const [profile, metrics, sessions, exercises, dailyValues, healthRecords, bloodPressure, journalTags, journal, loggedEntries, workoutRows, coachMemories] = await Promise.all([
    store.getProfile(),
    store.allMetrics(),
    store.allSessions(),
    store.allExercises(),
    store.dailyValues(),
    store.healthRecords(),
    store.allBloodPressure(),
    store.journalTags(),
    store.allJournal(),
    store.loggedEntries(0, 1_000_000),
    store.workouts.list(10_000),
    store.coachMemories(),
  ]);

  const segments = sessions.length > 0 ? await store.segmentsFor(sessions.map((s) => s.id)) : [];
  const workouts: PulseBackup["workouts"] = [];
  for (const session of workoutRows) {
    await slice();
    workouts.push({ session, samples: await store.workouts.samples(session.id) });
  }

  const hr: [number, number][] = [];
  const steps: [number, number][] = [];
  const hrv: [number, number][] = [];
  const bounds = await sampleBounds(store, metrics, sessions, exercises, today);
  if (bounds) {
    const step = CHUNK_DAYS * DAY_S;
    for (let t = bounds.lo; t <= bounds.hi; t += step) {
      const end = Math.min(t + step, bounds.hi + 1);
      const [hrChunk, stepsChunk, hrvChunk] = await Promise.all([
        store.readHr(t, end),
        store.readSteps(t, end),
        store.readHrv(t, end),
      ]);
      for (const s of hrChunk) hr.push([s.ts, s.bpm]);
      for (const s of stepsChunk) steps.push([s.ts, s.v]);
      for (const s of hrvChunk) hrv.push([s.ts, s.ms]);
      await slice();
    }
  }

  const cleanProfile: Omit<Profile, "photo"> | null = profile
    ? (({ photo: _photo, ...rest }) => rest)(profile)
    : null;

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now,
    timeZone,
    profile: cleanProfile,
    metrics,
    sessions,
    segments,
    exercises,
    dailyValues,
    healthRecords,
    bloodPressure,
    hr,
    steps,
    hrv,
    journalTags,
    journal,
    loggedEntries,
    workouts,
    coachMemories,
  };
}

/** Exports the full history backup as a JSON file via the system share sheet. */
export async function shareBackup(ctx: QueryCtx): Promise<ActionResult> {
  try {
    const backup = await exportBackupData(ctx);
    const [{ File, Paths }, Sharing] = await Promise.all([import("expo-file-system"), import("expo-sharing")]);
    if (!(await Sharing.isAvailableAsync())) return { ok: false, error: i18n.t("errors:export.sharingUnavailable") };
    const name = `pulse-backup-${todayOf(ctx)}.json`;
    const out = new File(Paths.cache, name);
    out.create({ overwrite: true });
    out.write(JSON.stringify(backup));
    await Sharing.shareAsync(out.uri, { mimeType: "application/json", dialogTitle: name });
    return { ok: true, data: undefined };
  } catch {
    return { ok: false, error: i18n.t("errors:export.failed") };
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isArr = <T>(v: unknown): v is T[] => Array.isArray(v);
const isDay = (v: unknown): v is string => typeof v === "string" && ISO_DAY.test(v);
const finiteOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function putInBatches<T>(items: T[], size: number, fn: (batch: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await fn(items.slice(i, i + size));
    await slice();
  }
}

function parseTupleSamples(raw: unknown): [number, number][] {
  if (!Array.isArray(raw)) return [];
  const out: [number, number][] = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2 && typeof item[0] === "number" && Number.isFinite(item[0]) && typeof item[1] === "number" && Number.isFinite(item[1])) {
      out.push([item[0], item[1]]);
    }
  }
  return out;
}

async function updateSyncStateAfterImport(store: Store, days: Iterable<string>): Promise<void> {
  let earliest: string | null = null;
  for (const d of days) {
    if (isDay(d) && (earliest === null || d < earliest)) earliest = d;
  }
  if (!earliest) return;
  const sync = await store.getSyncState();
  const nextFirst = sync.firstDay && sync.firstDay < earliest ? sync.firstDay : earliest;
  const nextSyncTs = sync.lastSyncTs ?? Math.floor(Date.now() / 1000);
  if (nextFirst !== sync.firstDay || nextSyncTs !== sync.lastSyncTs) {
    await store.setSyncState({ firstDay: nextFirst, lastSyncTs: nextSyncTs });
  }
}

async function importFullBackup(store: Store, obj: Record<string, unknown>, fallbackTz: string): Promise<ImportSummary> {
  const existingProfile = await store.getProfile();
  if (!existingProfile && isRecord(obj.profile) && isDay(obj.profile.birthDate) && (obj.profile.sex === "male" || obj.profile.sex === "female")) {
    await store.setProfile({ ...(obj.profile as Profile), photo: null });
  }
  const tz = existingProfile?.timeZone ?? (typeof obj.timeZone === "string" && obj.timeZone ? obj.timeZone : fallbackTz);
  const dirtyDays = new Set<string>();

  const metrics = isArr<Metrics>(obj.metrics) ? obj.metrics.filter((m) => isRecord(m) && isDay(m.day)) : [];
  for (const m of metrics) dirtyDays.add(m.day);
  await putInBatches(metrics, ROW_BATCH, (b) => store.upsertMetrics(b));

  const sessions = isArr<Session>(obj.sessions) ? obj.sessions.filter((s) => isRecord(s) && typeof s.id === "string" && isDay(s.day)) : [];
  const sessionIds = new Set(sessions.map((s) => s.id));
  const segments = isArr<Segment>(obj.segments) ? obj.segments.filter((s) => isRecord(s) && typeof s.sessionId === "string" && sessionIds.has(s.sessionId)) : [];
  for (const s of sessions) dirtyDays.add(s.day);
  if (sessions.length > 0) {
    for (let i = 0; i < sessions.length; i += ROW_BATCH) {
      const batch = sessions.slice(i, i + ROW_BATCH);
      const ids = new Set(batch.map((s) => s.id));
      await store.upsertSessions(batch, segments.filter((seg) => ids.has(seg.sessionId)));
      await slice();
    }
  }

  const exercises = isArr<Exercise>(obj.exercises) ? obj.exercises.filter((e) => isRecord(e) && typeof e.id === "string" && isDay(e.day)) : [];
  for (const e of exercises) dirtyDays.add(e.day);
  await putInBatches(exercises, ROW_BATCH, (b) => store.upsertExercises(b));

  const dailyValues = isArr<DailyValue>(obj.dailyValues) ? obj.dailyValues.filter((v) => isRecord(v) && typeof v.day === "string" && typeof v.key === "string" && typeof v.value === "number" && Number.isFinite(v.value)) : [];
  for (const v of dailyValues) if (isDay(v.day)) dirtyDays.add(v.day);
  await putInBatches(dailyValues, ROW_BATCH, (b) => store.upsertDailyValues(b));

  const healthRecords = isArr<HealthRecord>(obj.healthRecords) ? obj.healthRecords.filter((r) => isRecord(r) && typeof r.id === "string" && isDay(r.day)) : [];
  await putInBatches(healthRecords, ROW_BATCH, (b) => store.upsertHealthRecords(b));

  const bloodPressure = isArr<BloodPressureReading>(obj.bloodPressure) ? obj.bloodPressure.filter((r) => isRecord(r) && typeof r.id === "string" && isDay(r.day)) : [];
  await putInBatches(bloodPressure, ROW_BATCH, (b) => store.upsertBloodPressure(b));

  const hrTuples = parseTupleSamples(obj.hr);
  if (hrTuples.length > 0) {
    const hrSamples = hrTuples.map(([ts, bpm]) => {
      dirtyDays.add(localDay(ts, tz));
      return { ts, bpm };
    });
    await putInBatches(hrSamples, SAMPLE_BATCH, (b) => store.putHr(b));
  }

  const stepTuples = parseTupleSamples(obj.steps);
  if (stepTuples.length > 0) {
    const stepSamples = stepTuples.map(([ts, v]) => {
      dirtyDays.add(localDay(ts, tz));
      return { ts, v };
    });
    await putInBatches(stepSamples, SAMPLE_BATCH, (b) => store.putSteps(b));
  }

  const hrvTuples = parseTupleSamples(obj.hrv);
  if (hrvTuples.length > 0) {
    const hrvSamples = hrvTuples.map(([ts, ms]) => {
      dirtyDays.add(localDay(ts, tz));
      return { ts, ms };
    });
    await putInBatches(hrvSamples, SAMPLE_BATCH, (b) => store.putHrv(b));
  }

  const journalTags = isArr<JournalTagRow>(obj.journalTags)
    ? obj.journalTags.filter((t) => isRecord(t) && typeof t.tag === "string" && typeof t.label === "string")
    : [];
  if (journalTags.length > 0) await store.insertJournalTags(journalTags);

  const journal = isArr<JournalEntry>(obj.journal)
    ? obj.journal.filter((j) => isRecord(j) && isDay(j.day) && typeof j.tag === "string" && typeof j.value === "number" && Number.isFinite(j.value) && j.value >= 0)
    : [];
  for (let i = 0; i < journal.length; i++) {
    await store.setJournal(journal[i]);
    dirtyDays.add(journal[i].day);
    if ((i + 1) % ROW_BATCH === 0) await slice();
  }

  const loggedEntries = isArr<LoggedEntryRow>(obj.loggedEntries)
    ? obj.loggedEntries.filter((l) => isRecord(l) && typeof l.id === "string" && typeof l.type === "string" && isDay(l.day))
    : [];
  await putInBatches(loggedEntries, ROW_BATCH, (b) => store.addLoggedEntries(b));

  const workouts = isArr<{ session: RecordedWorkout; samples: WorkoutSample[] }>(obj.workouts)
    ? obj.workouts.filter((w) => isRecord(w) && isRecord(w.session) && typeof w.session.id === "string" && Array.isArray(w.samples))
    : [];
  for (const w of workouts) {
    const cursor = w.samples.length > 0 ? Math.max(...w.samples.map((s) => s.seq)) : 0;
    await store.workouts.ingest(w.session, w.samples, cursor);
    await slice();
  }

  const coachMemories = isArr<CoachMemoryRow>(obj.coachMemories)
    ? obj.coachMemories.filter((m) => isRecord(m) && typeof m.id === "string" && typeof m.text === "string")
    : [];
  for (const m of coachMemories) await store.putCoachMemory(m);

  if (dirtyDays.size > 0) await store.markIntradayDirty([...dirtyDays]);
  await store.putCheckpoint(null);
  await updateSyncStateAfterImport(store, dirtyDays);

  return {
    days: dirtyDays.size,
    sleepSessions: sessions.length,
    workouts: exercises.length + workouts.length,
    journalEntries: journal.length,
  };
}

async function importJournalExport(store: Store, obj: Record<string, unknown>): Promise<ImportSummary> {
  const behaviours = obj.behaviours as unknown[];
  const entries = obj.entries as unknown[];
  const tags: JournalTagRow[] = [];
  for (let i = 0; i < behaviours.length; i++) {
    const b = behaviours[i];
    if (isRecord(b) && typeof b.tag === "string" && typeof b.label === "string") {
      tags.push({ tag: b.tag, label: b.label, isDefault: !b.custom, hidden: !!b.hidden, position: i, ...(b.removed ? { removed: true } : {}) });
    }
  }
  if (tags.length > 0) await store.insertJournalTags(tags);

  const dirtyDays = new Set<string>();
  let journalEntries = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!isRecord(e) || !isDay(e.day) || typeof e.behaviour !== "string") continue;
    const val = typeof e.answer === "number" && Number.isFinite(e.answer) && e.answer >= 0 ? e.answer : null;
    if (val === null) continue;
    await store.setJournal({ day: e.day, tag: e.behaviour, value: val });
    dirtyDays.add(e.day);
    journalEntries++;
    if ((i + 1) % ROW_BATCH === 0) await slice();
  }
  if (dirtyDays.size > 0) await store.markIntradayDirty([...dirtyDays]);
  await store.putCheckpoint(null);
  return { days: dirtyDays.size, sleepSessions: 0, workouts: 0, journalEntries };
}

async function importDailyExport(store: Store, obj: Record<string, unknown>): Promise<ImportSummary> {
  const days = obj.days as unknown[];
  const existing = new Map((await store.allMetrics()).map((m) => [m.day, m]));
  const toUpsert: Metrics[] = [];
  const dirtyDays = new Set<string>();
  for (const row of days) {
    if (!isRecord(row) || !isDay(row.day)) continue;
    const hrvMs = finiteOrNull(row.hrv_ms);
    const rhrBpm = finiteOrNull(row.resting_hr_bpm);
    const respBpm = finiteOrNull(row.respiratory_rate_rpm);
    const spo2Pct = finiteOrNull(row.spo2_pct);
    const steps = finiteOrNull(row.steps);
    const weightKg = finiteOrNull(row.weight_kg);
    const bodyFatPct = finiteOrNull(row.body_fat_pct);
    const vo2maxDaily = finiteOrNull(row.vo2_max) ?? finiteOrNull(row.vo2max);
    const calories = finiteOrNull(row.calories_kcal) ?? finiteOrNull(row.calories);
    if (
      hrvMs === null && rhrBpm === null && respBpm === null && spo2Pct === null &&
      steps === null && weightKg === null && bodyFatPct === null && vo2maxDaily === null && calories === null
    ) continue;
    const base = existing.get(row.day) ?? emptyMetrics(row.day);
    const merged: Metrics = {
      ...base,
      hrvMs: hrvMs ?? base.hrvMs,
      rhrBpm: rhrBpm ?? base.rhrBpm,
      respBpm: respBpm ?? base.respBpm,
      spo2Pct: spo2Pct ?? base.spo2Pct,
      steps: steps ?? base.steps,
      weightKg: weightKg ?? base.weightKg,
      bodyFatPct: bodyFatPct ?? base.bodyFatPct,
      vo2maxDaily: vo2maxDaily ?? base.vo2maxDaily,
      calories: calories ?? base.calories,
    };
    toUpsert.push(merged);
    dirtyDays.add(row.day);
  }
  await putInBatches(toUpsert, ROW_BATCH, (b) => store.upsertMetrics(b));
  if (dirtyDays.size > 0) await store.markIntradayDirty([...dirtyDays]);
  await store.putCheckpoint(null);
  await updateSyncStateAfterImport(store, dirtyDays);
  return { days: dirtyDays.size, sleepSessions: 0, workouts: 0, journalEntries: 0 };
}

/**
 * Parses and merges ("embeds") an exported Pulse JSON history into `store`.
 * Supports full backups (`pulse-backup-*.json`), journal exports (`pulse-journal-*.json`), and daily exports (`pulse-daily-*.json`).
 */
export async function importHistoryFromJson(store: Store, rawText: string, fallbackTz = "UTC"): Promise<ActionResult<ImportSummary>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: i18n.t("errors:export.invalidFile") };
  }
  if (!isRecord(parsed)) return { ok: false, error: i18n.t("errors:export.invalidFile") };

  try {
    if (parsed.format === BACKUP_FORMAT && parsed.version === BACKUP_VERSION) {
      return { ok: true, data: await importFullBackup(store, parsed, fallbackTz) };
    }
    if (Array.isArray(parsed.behaviours) && Array.isArray(parsed.entries)) {
      return { ok: true, data: await importJournalExport(store, parsed) };
    }
    if (Array.isArray(parsed.days)) {
      return { ok: true, data: await importDailyExport(store, parsed) };
    }
    return { ok: false, error: i18n.t("errors:export.invalidFile") };
  } catch {
    return { ok: false, error: i18n.t("errors:export.importFailed") };
  }
}

export type PickImportResult = { canceled: true } | { canceled: false; summary: ImportSummary };

/** Opens the system file picker, imports the chosen Pulse history JSON into the Store, and rescores the history. */
export async function pickAndImportBackup(): Promise<ActionResult<PickImportResult>> {
  try {
    const [DocumentPicker, { File }, { appStore, appState, dataChanged, rescore }] = await Promise.all([
      import("expo-document-picker"),
      import("expo-file-system"),
      import("@/state/app"),
    ]);
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["application/json", "text/plain", "*/*"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.[0]) return { ok: true, data: { canceled: true } };

    const text = await new File(picked.assets[0].uri).text();
    const store = appStore();
    const tz = appState().profile?.timeZone ?? "UTC";
    const res = await importHistoryFromJson(store, text, tz);
    if (!res.ok) return res;

    dataChanged();
    await rescore();
    return { ok: true, data: { canceled: false, summary: res.data } };
  } catch {
    return { ok: false, error: i18n.t("errors:export.importFailed") };
  }
}
