import { describe, expect, it, vi } from "vitest";
import { openMemoryStore } from "@/data/memory";
import type { Profile } from "@/data/types";
import { mergeLifeBandSleeps } from "@/health/lifeBand";
import { fromWall } from "@/lib/time";
import { runPipeline } from "@/pipeline";
import { deleteManualNap, isManualNap, logNap } from "./nap";

vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: 34 },
  PermissionsAndroid: { PERMISSIONS: {}, requestMultiple: async () => ({}) },
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

vi.mock("../../modules/pulse-bt", () => ({
  lifeBandNativeAvailable: false,
  addLifeBandListener: () => ({ remove: () => {} }),
  lifeBandConnect: () => {},
  lifeBandDisconnect: () => {},
  lifeBandFind: () => {},
  lifeBandMeasure: () => {},
  lifeBandScan: () => {},
  lifeBandSetAlarm: () => {},
  lifeBandSetDnd: () => {},
  lifeBandSetStepGoal: () => {},
  lifeBandSetVibrationConfig: () => {},
  lifeBandState: () => null,
  lifeBandStopMeasure: () => {},
  lifeBandStopScan: () => {},
  lifeBandSyncHistory: () => {},
}));

const TZ = "Asia/Kolkata";
const profile: Profile = {
  birthDate: "2000-01-01",
  sex: "male",
  maxHr: 190,
  heightCm: 178,
  timeZone: TZ,
};

describe("manual nap logging", () => {
  it("logs a daytime nap, counts it in the pipeline, and deletes it", async () => {
    const store = openMemoryStore();
    await store.setProfile(profile);
    const ctx = { store, profile, timeZone: TZ };

    const res = await logNap(ctx, { day: "2026-12-27", startTime: "14:00", endTime: "14:45" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.isMain).toBe(false);
    expect(res.data.asleepMin).toBe(45);
    expect(res.data.day).toBe("2026-12-27");
    expect(isManualNap(res.data.id)).toBe(true);
    expect((await store.getSyncState()).firstDay).toBe("2026-12-27");

    await runPipeline(store, profile, { today: "2026-12-27" });
    const score = (await store.scoresIn({ from: "2026-12-27", to: "2026-12-27" }))[0];
    expect(score?.sleep?.naps.map((n) => n.asleepMin)).toEqual([45]);

    const del = await deleteManualNap(ctx, res.data.id);
    expect(del).toEqual({ ok: true, data: { day: "2026-12-27" } });
    expect(await store.allSessions()).toHaveLength(0);
  });

  it("handles an overnight nap crossing midnight and rejects invalid inputs", async () => {
    const store = openMemoryStore();
    await store.setProfile(profile);
    const ctx = { store, profile, timeZone: TZ };

    const cross = await logNap(ctx, { day: "2026-12-27", startTime: "23:30", endTime: "00:30" });
    expect(cross.ok).toBe(true);
    if (cross.ok) {
      expect(cross.data.day).toBe("2026-12-27");
      expect(cross.data.asleepMin).toBe(60);
    }

    expect((await logNap(ctx, { day: "2026-12-27", startTime: "14:00", endTime: "14:05" })).ok).toBe(false);
    expect((await logNap(ctx, { day: "2026-12-27", startTime: "10:00", endTime: "15:00" })).ok).toBe(false);
    expect((await logNap(ctx, { day: "2026-12-27", startTime: "bad", endTime: "15:00" })).ok).toBe(false);
    expect((await deleteManualNap(ctx, "lb-sleep-123-456")).ok).toBe(false);
  });
});

describe("mergeLifeBandSleeps", () => {
  const block = (d1: string, t1: string, d2: string, t2: string) => ({
    startTs: fromWall(`${d1}T${t1}`, TZ),
    endTs: fromWall(`${d2}T${t2}`, TZ),
    deepMin: 10,
    lightMin: 30,
    remMin: 5,
    awakeMin: 0,
    stages: [],
  });

  it("keeps evening and daytime naps separate while merging genuine overnight awakenings", () => {
    const merged = mergeLifeBandSleeps(
      [
        // Night sleep with a 30-min awakening at 03:00–03:30 -> should merge into 1 session
        block("2026-12-26", "23:30", "2026-12-27", "03:00"),
        block("2026-12-27", "03:30", "2026-12-27", "07:00"),
        // Morning nap 30 min after waking -> must stay separate
        block("2026-12-27", "07:30", "2026-12-27", "08:00"),
        // Evening nap 21:00–21:45 before 23:30 bedtime -> must stay separate
        block("2026-12-27", "21:00", "2026-12-27", "21:45"),
        block("2026-12-27", "23:30", "2026-12-28", "07:00"),
      ],
      TZ,
    );
    expect(merged).toHaveLength(4);
    expect(merged[0].startTs).toBe(fromWall("2026-12-26T23:30", TZ));
    expect(merged[0].endTs).toBe(fromWall("2026-12-27T07:00", TZ));
    expect(merged[1].startTs).toBe(fromWall("2026-12-27T07:30", TZ));
    expect(merged[2].startTs).toBe(fromWall("2026-12-27T21:00", TZ));
    expect(merged[3].startTs).toBe(fromWall("2026-12-27T23:30", TZ));
  });
});
