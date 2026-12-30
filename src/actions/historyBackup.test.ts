import { describe, expect, it } from "vitest";
import { openMemoryStore } from "@/data/memory";
import { seedDemo } from "@/data/seed";
import type { Profile } from "@/data/types";
import { runPipeline } from "@/pipeline";
import type { QueryCtx } from "@/queries/common";
import { ensureDefaultTags } from "@/queries/journal";
import { dailyTable, exportFile, getYourData } from "@/queries/settings";
import { BACKUP_FORMAT, BACKUP_VERSION, exportBackupData, importHistoryFromJson } from "./historyBackup";

const TZ = "Asia/Kolkata";
const TODAY = "2026-10-10";
const NOW = Math.floor(Date.parse("2026-10-10T10:00:00Z") / 1000);

const profile: Profile = {
  birthDate: "1992-05-14",
  sex: "male",
  maxHr: 188,
  heightCm: 178,
  timeZone: TZ,
  name: "Aditya",
  photo: "file:///data/user/0/in.portlabs.pulse/files/photo.jpg",
};

function ctxFor(store: ReturnType<typeof openMemoryStore>, p = profile): QueryCtx {
  return {
    store,
    profile: p,
    timeZone: p.timeZone,
    today: TODAY,
    now: NOW,
    sync: { lastSyncTs: NOW, firstDay: "2026-10-01", lastError: null },
  };
}

describe("backup export & import", () => {
  it("exports a full backup (stripping local photo URI) and restores it into an empty store", async () => {
    const src = openMemoryStore();
    await src.setProfile(profile);
    await ensureDefaultTags(src);
    await src.upsertMetrics([
      {
        day: "2026-10-09",
        hrvMs: 62,
        hrvDeepMs: 70,
        rhrBpm: 54,
        respBpm: 14.5,
        nightlyTempC: 36.4,
        spo2Pct: 98,
        vo2maxDaily: 48,
        vo2maxRun: null,
        steps: 8500,
        calories: 2300,
        weightKg: 72,
        bodyFatPct: 16,
        hrZones: null,
        lightModerateMin: 40,
        vigorousPeakMin: 20,
        tempBaselineC: null,
        tempSdC: null,
        rhrRangeLow: null,
        rhrRangeHigh: null,
        hrvRangeLow: null,
        hrvRangeHigh: null,
      },
    ]);
    const sleepStart = Math.floor(Date.parse("2026-10-08T17:30:00Z") / 1000);
    const sleepEnd = Math.floor(Date.parse("2026-10-09T01:30:00Z") / 1000);
    await src.upsertSessions(
      [
        {
          id: "sleep-1",
          day: "2026-10-09",
          startTs: sleepStart,
          endTs: sleepEnd,
          isMain: true,
          processed: true,
          stagesStatus: "SUCCEEDED",
          asleepMin: 440,
          awakeMin: 40,
          deepMin: 90,
          lightMin: 250,
          remMin: 100,
        },
      ],
      [{ sessionId: "sleep-1", startTs: sleepStart, endTs: sleepStart + 3600, stage: "light" }],
    );
    await src.upsertExercises([
      {
        id: "ex-1",
        day: "2026-10-09",
        startTs: sleepEnd + 3600,
        endTs: sleepEnd + 5400,
        type: "RUNNING",
        name: "Morning Run",
        calories: 320,
        distanceM: 5000,
      },
    ]);
    await src.putHr([
      { ts: sleepEnd + 3600, bpm: 145 },
      { ts: sleepEnd + 3660, bpm: 152 },
    ]);
    await src.putSteps([{ ts: sleepEnd + 3600, v: 160 }]);
    await src.putHrv([{ ts: sleepStart + 1800, ms: 65 }]);
    await src.setJournal({ day: "2026-10-09", tag: "alcohol", value: 0 });
    await src.addLoggedEntries([
      { id: "log-1", type: "hydration", ts: sleepEnd + 7200, day: "2026-10-09", data: { ml: 500 }, createdAt: NOW, source: "pulse" },
    ]);
    await src.workouts.ingest(
      {
        schemaVersion: 1,
        id: "w-1",
        type: "run",
        startedAt: sleepEnd + 3600,
        endedAt: sleepEnd + 5400,
        updatedAt: sleepEnd + 5400,
        status: "completed",
        activeMs: 1_800_000,
        revision: 1,
        seq: 1,
        epoch: 1,
        deviceId: "test-device",
        deviceName: null,
        timeZone: TZ,
        restingHr: 54,
        maxHr: 188,
        sex: "male",
        estimatedMaxHr: false,
        algorithmVersion: 1,
        link: "off",
        lastBpm: 152,
        lastSampleAt: sleepEnd + 5400,
        error: null,
        hcId: undefined,
      },
      [{ seq: 0, t: (sleepEnd + 3600) * 1000, elapsedMs: 1000, bpm: 145, epoch: 1, rrMs: [] }],
      1,
    );

    const backup = await exportBackupData(ctxFor(src));
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.profile).not.toBeNull();
    expect("photo" in (backup.profile ?? {})).toBe(false);
    expect(backup.hr).toHaveLength(2);
    expect(backup.workouts).toHaveLength(1);

    const dst = openMemoryStore();
    const res = await importHistoryFromJson(dst, JSON.stringify(backup), TZ);
    expect(res).toEqual({
      ok: true,
      data: { days: 2, sleepSessions: 1, workouts: 2, journalEntries: 1 },
    });

    expect((await dst.getProfile())?.name).toBe("Aditya");
    expect((await dst.allMetrics()).map((m) => m.day)).toEqual(["2026-10-09"]);
    expect((await dst.allSessions()).map((s) => s.id)).toEqual(["sleep-1"]);
    expect(await dst.segmentsFor(["sleep-1"])).toHaveLength(1);
    expect((await dst.allExercises()).map((e) => e.id)).toEqual(["ex-1"]);
    expect(await dst.readHr(0, NOW + 1000)).toHaveLength(2);
    expect(await dst.readSteps(0, NOW + 1000)).toHaveLength(1);
    expect(await dst.readHrv(0, NOW + 1000)).toHaveLength(1);
    expect(await dst.allJournal()).toEqual([{ day: "2026-10-09", tag: "alcohol", value: 0 }]);
    expect(await dst.loggedEntries(0, 10)).toHaveLength(1);
    expect(await dst.workouts.list(10)).toHaveLength(1);
    expect(await dst.takeIntradayDirty()).toContain("2026-10-09");
  });

  it("embeds another history into an existing store without overwriting the owner's profile or existing days", async () => {
    const other = openMemoryStore();
    await seedDemo(other, { today: "2026-08-15", timeZone: TZ });
    const otherProfile = (await other.getProfile())!;
    const backup = await exportBackupData({
      store: other,
      profile: otherProfile,
      timeZone: TZ,
      today: "2026-08-15",
      now: NOW,
      sync: { lastSyncTs: NOW, firstDay: null, lastError: null },
    });

    const mine = openMemoryStore();
    await mine.setProfile(profile);
    await ensureDefaultTags(mine);
    await mine.upsertMetrics([
      {
        day: TODAY,
        hrvMs: 70,
        hrvDeepMs: null,
        rhrBpm: 50,
        respBpm: 14,
        nightlyTempC: null,
        spo2Pct: 99,
        vo2maxDaily: null,
        vo2maxRun: null,
        steps: 10_000,
        calories: 2400,
        weightKg: null,
        bodyFatPct: null,
        hrZones: null,
        lightModerateMin: null,
        vigorousPeakMin: null,
        tempBaselineC: null,
        tempSdC: null,
        rhrRangeLow: null,
        rhrRangeHigh: null,
        hrvRangeLow: null,
        hrvRangeHigh: null,
      },
    ]);
    await mine.putCheckpoint(JSON.stringify({ lastDay: TODAY }));

    const res = await importHistoryFromJson(mine, JSON.stringify(backup), TZ);
    expect(res.ok).toBe(true);
    // Existing profile (including photo) is preserved.
    expect(await mine.getProfile()).toEqual(profile);
    // Checkpoint is cleared so stage 2 replays from the earliest imported day.
    expect(await mine.getCheckpoint()).toBeNull();
    // Both today's existing metrics and the embedded history exist.
    const days = (await mine.allMetrics()).map((m) => m.day);
    expect(days).toContain(TODAY);
    expect(days).toContain("2026-08-15");

    // Pipeline runs cleanly over the merged history.
    await runPipeline(mine, profile, { today: TODAY });
    const scored = await mine.getScores("2026-08-15");
    expect(scored).not.toBeNull();
  });

  it("imports a journal JSON export and a daily JSON export", async () => {
    const src = openMemoryStore();
    await src.setProfile(profile);
    await ensureDefaultTags(src);
    await src.setJournal({ day: "2026-10-05", tag: "meditation", value: 1 });
    await src.upsertMetrics([
      {
        day: "2026-10-05",
        hrvMs: 58,
        hrvDeepMs: null,
        rhrBpm: 55,
        respBpm: null,
        nightlyTempC: null,
        spo2Pct: null,
        vo2maxDaily: null,
        vo2maxRun: null,
        steps: 6400,
        calories: null,
        weightKg: 71.5,
        bodyFatPct: null,
        hrZones: null,
        lightModerateMin: null,
        vigorousPeakMin: null,
        tempBaselineC: null,
        tempSdC: null,
        rhrRangeLow: null,
        rhrRangeHigh: null,
        hrvRangeLow: null,
        hrvRangeHigh: null,
      },
    ]);

    const journalExport = await exportFile(ctxFor(src), "journal", "json");
    const dailyExport = await exportFile(ctxFor(src), "daily", "json");

    const dst = openMemoryStore();
    const jRes = await importHistoryFromJson(dst, journalExport.body, TZ);
    expect(jRes).toEqual({ ok: true, data: { days: 1, sleepSessions: 0, workouts: 0, journalEntries: 1 } });
    expect(await dst.allJournal()).toEqual([{ day: "2026-10-05", tag: "meditation", value: 1 }]);

    const dRes = await importHistoryFromJson(dst, dailyExport.body, TZ);
    expect(dRes).toEqual({ ok: true, data: { days: 1, sleepSessions: 0, workouts: 0, journalEntries: 0 } });
    expect((await dst.allMetrics())[0]).toMatchObject({ day: "2026-10-05", hrvMs: 58, rhrBpm: 55, steps: 6400, weightKg: 71.5 });
  });

  it("updates syncState.firstDay on import so Your data and Daily scores show rows", async () => {
    const src = openMemoryStore();
    await src.setProfile(profile);
    await src.upsertMetrics([
      {
        day: "2026-10-08",
        hrvMs: 60,
        hrvDeepMs: null,
        rhrBpm: 54,
        respBpm: 14,
        nightlyTempC: 36.5,
        spo2Pct: 98,
        vo2maxDaily: null,
        vo2maxRun: null,
        steps: 7000,
        calories: 2100,
        weightKg: null,
        bodyFatPct: null,
        hrZones: null,
        lightModerateMin: null,
        vigorousPeakMin: null,
        tempBaselineC: null,
        tempSdC: null,
        rhrRangeLow: null,
        rhrRangeHigh: null,
        hrvRangeLow: null,
        hrvRangeHigh: null,
      },
    ]);
    const payload = await exportBackupData(ctxFor(src));

    const dst = openMemoryStore();
    await dst.setProfile(profile);
    const res = await importHistoryFromJson(dst, JSON.stringify(payload), TZ);
    expect(res.ok).toBe(true);
    const sync = await dst.getSyncState();
    expect(sync.firstDay).toBe("2026-10-08");

    await runPipeline(dst, profile, { today: TODAY });
    const freshCtx: QueryCtx = {
      store: dst,
      profile,
      timeZone: TZ,
      today: TODAY,
      now: NOW,
      sync,
    };
    const yourData = await getYourData(freshCtx);
    const table = await dailyTable(freshCtx);
    expect(yourData.first).toBe("2026-10-08");
    expect(yourData.days).toBeGreaterThan(0);
    expect(table.rows.length).toBeGreaterThan(0);
  });

  it("rejects invalid JSON and unrecognized files", async () => {
    const store = openMemoryStore();
    expect((await importHistoryFromJson(store, "{not json")).ok).toBe(false);
    expect((await importHistoryFromJson(store, JSON.stringify({ hello: "world" }))).ok).toBe(false);
  });
});
