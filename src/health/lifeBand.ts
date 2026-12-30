// Direct BLE controller & Store sync for HealthWear / Yucheng Life Band (via modules/pulse-bt).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PermissionsAndroid, Platform, type Permission } from "react-native";
import { addDays, localDay, localMidnight, wall } from "@/lib/time";
import type { Store } from "@/data/store";
import {
  emptyMetrics,
  type BloodPressureReading,
  type DailyValue,
  type HrSample,
  type HrvSample,
  type Metrics,
  type Segment,
  type Session,
  type Stage,
  type StepsMinute,
} from "@/data/types";
import {
  addLifeBandListener,
  lifeBandConnect,
  lifeBandDisconnect,
  lifeBandFindBand,
  lifeBandMeasure,
  lifeBandNativeAvailable,
  lifeBandPollSteps,
  lifeBandScan,
  lifeBandSetAlarm,
  lifeBandSetDnd,
  lifeBandSetStepGoal,
  lifeBandSetVibrationConfig,
  lifeBandState,
  lifeBandStopMeasure,
  lifeBandStopScan,
  lifeBandSyncHistory,
  type LifeBandHistoryPayload,
  type LifeBandMeasureType,
} from "../../modules/pulse-bt";

export const LIFE_BAND_DEVICE_KEY = "pulse.lifeband.device";
export const LIFE_BAND_PREFS_KEY = "pulse.lifeband.prefs";

export type LifeBandPrefs = {
  alarmEnabled: boolean;
  alarmHour: number;
  alarmMin: number;
  dndEnabled: boolean;
  dndStartHour: number;
  dndEndHour: number;
  masterVibrationEnabled: boolean;
  sedentaryReminder: boolean;
  sedentaryIntervalMin: number;
  sedentaryStartHour: number;
  sedentaryEndHour: number;
  antiLostAlert: boolean;
  hrAlarm: boolean;
  hrAlarmBpm: number;
  stepGoal: number;
  hrZoneAlert: boolean;
  hrZoneBpm: number;
};

const DEFAULT_PREFS: LifeBandPrefs = {
  alarmEnabled: false,
  alarmHour: 7,
  alarmMin: 0,
  dndEnabled: false,
  dndStartHour: 23,
  dndEndHour: 7,
  masterVibrationEnabled: false,
  sedentaryReminder: false,
  sedentaryIntervalMin: 45,
  sedentaryStartHour: 9,
  sedentaryEndHour: 21,
  antiLostAlert: false,
  hrAlarm: false,
  hrAlarmBpm: 160,
  stepGoal: 8000,
  hrZoneAlert: false,
  hrZoneBpm: 160,
};

function pushVibrationPrefs(p: LifeBandPrefs) {
  lifeBandSetVibrationConfig({
    masterEnabled: p.masterVibrationEnabled,
    sedentaryEnabled: p.sedentaryReminder,
    sedentaryIntervalMin: p.sedentaryIntervalMin,
    sedentaryStartHour: p.sedentaryStartHour,
    sedentaryEndHour: p.sedentaryEndHour,
    antiLoseEnabled: p.antiLostAlert,
    hrAlarmEnabled: p.hrAlarm,
    hrAlarmBpm: p.hrAlarmBpm,
  });
}

export type LifeBandDevice = { address: string; name: string | null };
export type LifeBandFound = LifeBandDevice & { rssi: number };

export type LifeBandLiveTelemetry = {
  ts: number | null;
  hr: number | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  spo2: number | null;
  tempC: number | null;
  respBpm: number | null;
  hrvMs: number | null;
  stress: number | null;
  steps: number | null;
  distanceM: number | null;
  caloriesKcal: number | null;
};

export type LifeBandSnapshot = {
  available: boolean;
  connected: boolean;
  connecting: boolean;
  scanning: boolean;
  syncing: boolean;
  syncMessage: string | null;
  measurementStatus: string | null;
  activeMeasurement: string | null;
  device: LifeBandDevice | null;
  remembered: LifeBandDevice | null;
  batteryPct: number | null;
  firmware: string | null;
  found: LifeBandFound[];
  live: LifeBandLiveTelemetry;
  prefs: LifeBandPrefs;
  error: string | null;
};

const EMPTY_LIVE: LifeBandLiveTelemetry = {
  ts: null,
  hr: null,
  systolicBp: null,
  diastolicBp: null,
  spo2: null,
  tempC: null,
  respBpm: null,
  hrvMs: null,
  stress: null,
  steps: null,
  distanceM: null,
  caloriesKcal: null,
};

let snap: LifeBandSnapshot = {
  available: lifeBandNativeAvailable,
  connected: false,
  connecting: false,
  scanning: false,
  syncing: false,
  syncMessage: null,
  measurementStatus: null,
  activeMeasurement: null,
  device: null,
  remembered: null,
  batteryPct: null,
  firmware: null,
  found: [],
  live: EMPTY_LIVE,
  prefs: DEFAULT_PREFS,
  error: null,
};

const listeners = new Set<() => void>();
const liveHrListeners = new Set<(sample: { t: number; bpm: number; rrMs: number[] }) => void>();
const connectedListeners = new Set<() => void>();
const livePersistListeners = new Set<(live: LifeBandLiveTelemetry) => void>();
const backgroundSyncListeners = new Set<(payload: LifeBandHistoryPayload) => void>();
let started = false;
let scanStopTimer: ReturnType<typeof setTimeout> | null = null;
let lastPersistAt = 0;
let lastPersistedSteps: number | null = null;
let lastPersistedBpKey: string | null = null;
let lastPersistedSpo2: number | null = null;
let lastPersistedHr: number | null = null;
let lastPersistedHrv: number | null = null;
let lastPersistedTemp: number | null = null;
let lastPersistedResp: number | null = null;
let lastHrBuzzAt = 0;

function emit() {
  for (const l of listeners) l();
}

function patch(p: Partial<LifeBandSnapshot>) {
  snap = { ...snap, ...p };
  emit();
}

async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS === "ios") return true;
  if (Platform.OS !== "android") return false;
  const api = typeof Platform.Version === "number" ? Platform.Version : parseInt(String(Platform.Version), 10) || 0;
  const perms: Permission[] =
    api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const res = await PermissionsAndroid.requestMultiple(perms);
  return perms.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED);
}

export const lifeBand = {
  getSnapshot: () => snap,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  onLiveHr(l: (sample: { t: number; bpm: number; rrMs: number[] }) => void) {
    liveHrListeners.add(l);
    return () => {
      liveHrListeners.delete(l);
    };
  },
  onConnected(l: () => void) {
    connectedListeners.add(l);
    return () => {
      connectedListeners.delete(l);
    };
  },
  onLivePersist(l: (live: LifeBandLiveTelemetry) => void) {
    livePersistListeners.add(l);
    return () => {
      livePersistListeners.delete(l);
    };
  },
  onBackgroundSync(l: (payload: LifeBandHistoryPayload) => void) {
    backgroundSyncListeners.add(l);
    return () => {
      backgroundSyncListeners.delete(l);
    };
  },
  pollSteps() {
    lifeBandPollSteps();
  },

  start() {
    if (started) return () => { };
    started = true;

    const nativeSnap = lifeBandState();
    if (nativeSnap) {
      patch({
        connected: nativeSnap.connected,
        connecting: nativeSnap.connecting,
        scanning: nativeSnap.scanning,
        syncing: nativeSnap.syncing,
        batteryPct: nativeSnap.batteryPct,
        firmware: nativeSnap.firmware,
        device: nativeSnap.address ? { address: nativeSnap.address, name: nativeSnap.name } : null,
      });
    }

    const subs = [
      addLifeBandListener("onLifeBandFound", (e) => {
        const next = [
          ...snap.found.filter((d) => d.address !== e.address),
          { address: e.address, name: e.name, rssi: e.rssi },
        ].sort((a, b) => b.rssi - a.rssi);
        patch({ found: next });
      }),
      addLifeBandListener("onLifeBandScanState", (e) => {
        patch({ scanning: e.scanning });
      }),
      addLifeBandListener("onLifeBandState", (e) => {
        const becameConnected = e.connected && !snap.connected;
        patch({
          connected: e.connected,
          connecting: e.connecting,
          batteryPct: e.batteryPct ?? snap.batteryPct,
          firmware: e.firmware ?? snap.firmware,
          device: e.address ? { address: e.address, name: e.name } : null,
          error: null,
        });
        if (becameConnected) {
          const p = snap.prefs;
          pushVibrationPrefs(p);
          if (p.alarmEnabled) lifeBandSetAlarm(true, p.alarmHour, p.alarmMin);
          lifeBandSetDnd(p.dndEnabled, p.dndStartHour, 0, p.dndEndHour, 0);
          lifeBandSetStepGoal(p.stepGoal);
          for (const l of connectedListeners) l();
        }
      }),
      addLifeBandListener("onLifeBandLive", (e) => {
        const nextLive: LifeBandLiveTelemetry = {
          ts: e.ts ?? snap.live.ts,
          hr: e.hr ?? snap.live.hr,
          systolicBp: e.systolicBp ?? snap.live.systolicBp,
          diastolicBp: e.diastolicBp ?? snap.live.diastolicBp,
          spo2: e.spo2 ?? snap.live.spo2,
          tempC: e.tempC ?? snap.live.tempC,
          respBpm: e.respBpm ?? snap.live.respBpm,
          hrvMs: e.hrvMs ?? snap.live.hrvMs,
          stress: e.stress ?? snap.live.stress,
          steps: e.steps != null && e.steps > 0 ? e.steps : snap.live.steps,
          distanceM: e.distanceM != null && e.distanceM > 0 ? e.distanceM : snap.live.distanceM,
          caloriesKcal: e.caloriesKcal != null && e.caloriesKcal > 0 ? e.caloriesKcal : snap.live.caloriesKcal,
        };
        patch({
          live: nextLive,
          batteryPct: e.batteryPct ?? snap.batteryPct,
        });
        if ((e.hr != null && e.hr > 0) || (e.rrMs != null && e.rrMs > 0)) {
          if (snap.prefs.hrZoneAlert && e.hr != null && e.hr >= snap.prefs.hrZoneBpm) {
            const nowMs = Date.now();
            if (nowMs - lastHrBuzzAt > 60_000) {
              lastHrBuzzAt = nowMs;
              lifeBandFindBand(true, 1);
            }
          }
          const sample = {
            t: Date.now(),
            bpm: e.hr ?? 0,
            rrMs: e.rrMs && e.rrMs > 0 ? [e.rrMs] : [],
          };
          for (const l of liveHrListeners) l(sample);
        }
        const now = Date.now();
        const bpKey = nextLive.systolicBp != null && nextLive.diastolicBp != null ? `${nextLive.systolicBp}/${nextLive.diastolicBp}` : null;
        const changed =
          (e.hr != null && e.hr >= 30 && e.hr <= 220 && (e.hr !== lastPersistedHr || now - lastPersistAt > 15_000)) ||
          (e.hrvMs != null && e.hrvMs !== lastPersistedHrv) ||
          (e.tempC != null && e.tempC !== lastPersistedTemp) ||
          (e.respBpm != null && e.respBpm !== lastPersistedResp) ||
          (nextLive.steps != null && nextLive.steps !== lastPersistedSteps) ||
          (bpKey != null && bpKey !== lastPersistedBpKey) ||
          (nextLive.spo2 != null && nextLive.spo2 !== lastPersistedSpo2);
        if (changed && now - lastPersistAt > 3_000) {
          lastPersistAt = now;
          if (e.hr != null) lastPersistedHr = e.hr;
          if (e.hrvMs != null) lastPersistedHrv = e.hrvMs;
          if (e.tempC != null) lastPersistedTemp = e.tempC;
          if (e.respBpm != null) lastPersistedResp = e.respBpm;
          lastPersistedSteps = nextLive.steps;
          lastPersistedBpKey = bpKey;
          lastPersistedSpo2 = nextLive.spo2;
          for (const l of livePersistListeners) l(nextLive);
        }
      }),
      addLifeBandListener("onLifeBandMeasurement", (e) => {
        patch({ measurementStatus: e.status, activeMeasurement: e.activeType });
      }),
      addLifeBandListener("onLifeBandHistoryStatus", (e) => {
        patch({ syncing: e.syncing, syncMessage: e.message });
      }),
      addLifeBandListener("onLifeBandBackgroundSync", (payload) => {
        for (const l of backgroundSyncListeners) l(payload);
      }),
    ];

    void AsyncStorage.getItem(LIFE_BAND_PREFS_KEY)
      .then((raw) => {
        if (!raw) return;
        patch({ prefs: { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<LifeBandPrefs>) } });
      })
      .catch(() => { });

    void AsyncStorage.getItem(LIFE_BAND_DEVICE_KEY)
      .then((raw) => {
        if (!raw) return;
        const dev = JSON.parse(raw) as LifeBandDevice;
        patch({ remembered: dev });
        if (lifeBandNativeAvailable && !snap.connected && !snap.connecting) {
          void requestBlePermissions().then((ok) => {
            if (ok) lifeBandConnect(dev.address, dev.name);
          });
        }
      })
      .catch(() => { });

    return () => {
      for (const s of subs) s?.remove();
    };
  },

  async scan() {
    if (!lifeBandNativeAvailable) {
      patch({ error: "Bluetooth module unavailable" });
      return;
    }
    const ok = await requestBlePermissions();
    if (!ok) {
      patch({ error: "Bluetooth permission required" });
      return;
    }
    patch({ found: [], error: null, scanning: true });
    const startedScan = lifeBandScan();
    if (!startedScan) {
      patch({ scanning: false, error: "Turn on Bluetooth to scan for your Life Band" });
      return;
    }
    if (scanStopTimer) clearTimeout(scanStopTimer);
    scanStopTimer = setTimeout(() => {
      lifeBandStopScan();
      patch({ scanning: false });
    }, 15_000);
  },

  stopScan() {
    if (scanStopTimer) {
      clearTimeout(scanStopTimer);
      scanStopTimer = null;
    }
    lifeBandStopScan();
    patch({ scanning: false });
  },

  async connect(address: string, name: string | null) {
    const ok = await requestBlePermissions();
    if (!ok) {
      patch({ error: "Bluetooth permission required" });
      return;
    }
    const dev: LifeBandDevice = { address, name };
    await AsyncStorage.setItem(LIFE_BAND_DEVICE_KEY, JSON.stringify(dev)).catch(() => { });
    patch({ remembered: dev, error: null, connecting: true });
    lifeBandConnect(address, name);
  },

  disconnect() {
    lifeBandDisconnect();
    patch({ connected: false, connecting: false, measurementStatus: null, activeMeasurement: null });
  },

  async forget() {
    lifeBandDisconnect();
    await AsyncStorage.removeItem(LIFE_BAND_DEVICE_KEY).catch(() => { });
    patch({
      remembered: null,
      device: null,
      connected: false,
      connecting: false,
      batteryPct: null,
      firmware: null,
      live: EMPTY_LIVE,
    });
  },

  findBand() {
    lifeBandFindBand(true, 5);
  },

  async updatePrefs(next: Partial<LifeBandPrefs>) {
    const prev = snap.prefs;
    const merged: LifeBandPrefs = { ...prev, ...next };
    patch({ prefs: merged });
    await AsyncStorage.setItem(LIFE_BAND_PREFS_KEY, JSON.stringify(merged)).catch(() => { });
    if (!snap.connected) return;
    if ("alarmEnabled" in next || "alarmHour" in next || "alarmMin" in next) {
      if (!merged.alarmEnabled && prev.alarmEnabled) {
        lifeBandSetAlarm(false, prev.alarmHour, prev.alarmMin);
      } else if (merged.alarmEnabled) {
        if (prev.alarmEnabled && (prev.alarmHour !== merged.alarmHour || prev.alarmMin !== merged.alarmMin)) {
          lifeBandSetAlarm(false, prev.alarmHour, prev.alarmMin);
        }
        lifeBandSetAlarm(true, merged.alarmHour, merged.alarmMin);
      }
    }
    if ("dndEnabled" in next || "dndStartHour" in next || "dndEndHour" in next) {
      lifeBandSetDnd(merged.dndEnabled, merged.dndStartHour, 0, merged.dndEndHour, 0);
    }
    if (
      "masterVibrationEnabled" in next ||
      "sedentaryReminder" in next ||
      "sedentaryIntervalMin" in next ||
      "sedentaryStartHour" in next ||
      "sedentaryEndHour" in next ||
      "antiLostAlert" in next ||
      "hrAlarm" in next ||
      "hrAlarmBpm" in next
    ) {
      pushVibrationPrefs(merged);
    }
    if ("stepGoal" in next) {
      lifeBandSetStepGoal(merged.stepGoal);
    }
  },

  measure(type: LifeBandMeasureType) {
    measureAllToken++;
    lifeBandMeasure(type);
  },

  stopMeasure() {
    measureAllToken++;
    if (measureAllTimer) {
      clearTimeout(measureAllTimer);
      measureAllTimer = null;
    }
    lifeBandStopMeasure();
    patch({ measurementStatus: null, activeMeasurement: null });
  },

  measureAll() {
    if (!snap.connected) {
      patch({ error: "Connect your Life Band first" });
      return;
    }
    const token = ++measureAllToken;
    const sequence: { key: LifeBandMeasureType; label: string }[] = [
      { key: "hr", label: "Heart Rate" },
      { key: "bp", label: "Blood Pressure" },
      { key: "spo2", label: "SpO₂" },
      { key: "temp", label: "Temperature" },
      { key: "stress", label: "Stress / HRV" },
    ];
    let idx = 0;
    const runNext = () => {
      if (token !== measureAllToken || !snap.connected) return;
      if (idx >= sequence.length) {
        lifeBandStopMeasure();
        patch({ measurementStatus: "All readings updated", activeMeasurement: null });
        measureAllTimer = setTimeout(() => {
          if (token === measureAllToken) patch({ measurementStatus: null });
        }, 3_000);
        return;
      }
      const step = sequence[idx++];
      patch({ measurementStatus: `Measuring ${step.label} (${idx}/${sequence.length})…`, activeMeasurement: step.key });
      lifeBandMeasure(step.key);
      measureAllTimer = setTimeout(runNext, 16_000);
    };
    runNext();
  },
};

let measureAllToken = 0;
let measureAllTimer: ReturnType<typeof setTimeout> | null = null;

function mapStage(stage: string): Stage {
  switch (stage) {
    case "deep":
      return "deep";
    case "rem":
      return "rem";
    case "wake":
    case "awake":
      return "awake";
    default:
      return "light";
  }
}

export async function persistLiveLifeBand(
  store: Store,
  timeZone: string,
  live: LifeBandLiveTelemetry,
): Promise<{ changed: boolean; intradayDirty: boolean }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const ts = live.ts ?? nowSec;
  const today = localDay(nowSec, timeZone);
  let changed = false;
  let intradayDirty = false;

  if (live.hr != null && live.hr >= 30 && live.hr <= 220) {
    const added = await store.putHr([{ ts, bpm: Math.round(live.hr) }]);
    if (added) {
      changed = true;
      intradayDirty = true;
    }
  }

  if (live.hrvMs != null && live.hrvMs >= 5 && live.hrvMs <= 500) {
    const added = await store.putHrv([{ ts, ms: live.hrvMs }]);
    if (added) {
      changed = true;
      intradayDirty = true;
    }
  }

  const hasDailyUpdate =
    (live.steps != null && live.steps > 0) ||
    (live.caloriesKcal != null && live.caloriesKcal > 0) ||
    (live.spo2 != null && live.spo2 > 0) ||
    (live.tempC != null && live.tempC > 0) ||
    (live.respBpm != null && live.respBpm > 0) ||
    (live.hrvMs != null && live.hrvMs >= 5 && live.hrvMs <= 500);

  if (hasDailyUpdate) {
    const existing = (await store.allMetrics()).find((m) => m.day === today);
    const m = existing ? { ...existing } : emptyMetrics(today);
    let metricsChanged = false;
    if (live.steps != null && live.steps > 0 && m.steps !== live.steps) {
      m.steps = Math.max(m.steps ?? 0, live.steps);
      metricsChanged = true;
    }
    if (live.steps != null && live.steps > 0) {
      const todayStart = localMidnight(today, timeZone);
      const todayEnd = localMidnight(addDays(today, 1), timeZone);
      const existingMins = await store.readSteps(todayStart, todayEnd);
      const existingSum = existingMins.reduce((acc, row) => acc + row.v, 0);
      const delta = live.steps - existingSum;
      if (delta > 0) {
        const curMinTs = Math.floor(ts / 60) * 60;
        const curRow = existingMins.find((r) => r.ts === curMinTs);
        await store.putSteps([{ ts: curMinTs, v: (curRow?.v ?? 0) + delta }]);
        changed = true;
      }
    }
    if (live.caloriesKcal != null && live.caloriesKcal > 0 && m.calories !== live.caloriesKcal) {
      m.calories = live.caloriesKcal;
      metricsChanged = true;
    }
    if (live.spo2 != null && live.spo2 > 0 && m.spo2Pct !== live.spo2) {
      m.spo2Pct = live.spo2;
      metricsChanged = true;
    }
    if (live.tempC != null && live.tempC > 0 && m.nightlyTempC !== live.tempC) {
      m.nightlyTempC = live.tempC;
      metricsChanged = true;
    }
    if (live.respBpm != null && live.respBpm > 0 && m.respBpm !== live.respBpm) {
      m.respBpm = live.respBpm;
      metricsChanged = true;
    }
    if (live.hrvMs != null && live.hrvMs >= 5 && live.hrvMs <= 500 && m.hrvMs !== live.hrvMs) {
      m.hrvMs = live.hrvMs;
      metricsChanged = true;
    }
    if (metricsChanged) {
      await store.upsertMetrics([m]);
      changed = true;
    }
    if (live.distanceM && live.distanceM > 0) {
      await store.upsertDailyValues([{ day: today, key: "distance_m", value: live.distanceM }]);
    }
  }

  if (live.systolicBp != null && live.diastolicBp != null) {
    await store.upsertBloodPressure([
      {
        id: `lb-bp-${ts}`,
        ts,
        day: localDay(ts, timeZone),
        systolicMmhg: live.systolicBp,
        diastolicMmhg: live.diastolicBp,
        sourcePlatform: "life_band",
        sourceDevice: snap.device?.name ?? "LIFE BAND",
        quality: "direct",
        importedAt: nowSec,
      },
    ]);
    changed = true;
  }

  if (intradayDirty) {
    await store.markIntradayDirty([today]);
  }
  if (changed) {
    await updateSyncStateWithDays(store, nowSec, [today]);
  }
  return { changed, intradayDirty };
}

async function updateSyncStateWithDays(store: Store, nowSec: number, days: Iterable<string>): Promise<void> {
  let earliest: string | null = null;
  for (const d of days) {
    if (earliest === null || d < earliest) earliest = d;
  }
  const sync = await store.getSyncState();
  const nextFirst = earliest ? (sync.firstDay && sync.firstDay < earliest ? sync.firstDay : earliest) : sync.firstDay;
  await store.setSyncState({ lastSyncTs: nowSec, lastError: null, ...(nextFirst ? { firstDay: nextFirst } : {}) });
}

/**
 * Syncs history from the connected Life Band into Pulse's Store.
 * Waits briefly if the band is currently connecting.
 * Returns { synced: true, records } if the band was connected and synced,
 * or { synced: false, records: 0 } if the band isn't connected right now.
 */
export async function syncLifeBand(
  store: Store,
  opts: { timeZone: string; onProgress?: (step: string, done: number, total: number) => void },
): Promise<{ synced: boolean; records: number }> {
  let st = lifeBandState();
  if (!st?.connected && st?.connecting) {
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
      st = lifeBandState();
      if (st?.connected || !st?.connecting) break;
    }
  }
  if (!st?.connected) {
    return { synced: false, records: 0 };
  }

  opts.onProgress?.("read:LifeBand", 0, 2);
  const payload: LifeBandHistoryPayload = await lifeBandSyncHistory();
  opts.onProgress?.("write", 1, 2);
  await ingestLifeBandPayload(store, opts.timeZone, payload);
  opts.onProgress?.("done", 2, 2);
  return { synced: true, records: payload.records };
}

/**
 * Deduplicates overlapping Life Band sleep blocks and merges only genuine broken overnight sleeps
 * (quick <=15 min breaks, or <=45 min awakenings where both sides are in the 22:00–07:00 overnight window).
 * Daytime and evening naps are kept separate so Pulse records them as naps (isMain: false).
 */
export function mergeLifeBandSleeps<
  T extends {
    startTs: number;
    endTs: number;
    deepMin: number;
    lightMin: number;
    remMin: number;
    awakeMin: number;
    stages: { stage: string; startTs: number; endTs: number }[];
  },
>(rawInput: T[], timeZone: string): T[] {
  const rawSleeps = rawInput
    .filter((s) => s.endTs > s.startTs && s.endTs - s.startTs >= 10 * 60)
    .slice()
    .sort((a, b) => a.startTs - b.startTs || b.endTs - a.endTs);

  const stageTotalSec = (s: T) => s.deepMin + s.lightMin + s.remMin;
  const mergedSleeps: T[] = [];
  for (const s of rawSleeps) {
    const prev = mergedSleeps.at(-1);
    if (!prev) {
      mergedSleeps.push({ ...s, stages: [...s.stages] });
      continue;
    }
    const gapSec = s.startTs - prev.endTs;
    if (gapSec <= 0) {
      // Overlapping or duplicate sleep record from band: keep the richer/longer union without double-counting durations
      const prevSpan = prev.endTs - prev.startTs;
      const curSpan = s.endTs - s.startTs;
      const keepCur =
        (s.stages.length > 0 && prev.stages.length === 0) ||
        (s.stages.length === prev.stages.length && (curSpan > prevSpan || stageTotalSec(s) > stageTotalSec(prev)));
      if (keepCur) {
        mergedSleeps[mergedSleeps.length - 1] = {
          ...s,
          startTs: Math.min(prev.startTs, s.startTs),
          endTs: Math.max(prev.endTs, s.endTs),
          stages: [...s.stages],
        };
      } else if (s.endTs > prev.endTs) {
        mergedSleeps[mergedSleeps.length - 1] = {
          ...prev,
          endTs: s.endTs,
          stages: [...prev.stages, ...s.stages.filter((st) => st.startTs >= prev.endTs)],
        };
      }
      continue;
    }
    const prevEndHour = Number(wall(prev.endTs, timeZone).time.slice(0, 2));
    const curStartHour = Number(wall(s.startTs, timeZone).time.slice(0, 2));
    const isOvernightWake = (prevEndHour >= 22 || prevEndHour < 7) && (curStartHour >= 22 || curStartHour < 7);
    const maxGapSec = isOvernightWake ? 45 * 60 : 15 * 60;
    if (gapSec <= maxGapSec) {
      const mergedStages = [...prev.stages];
      if (gapSec > 0 && prev.stages.length > 0 && s.stages.length > 0) {
        mergedStages.push({ stage: "wake", startTs: prev.endTs, endTs: s.startTs });
      }
      mergedStages.push(...s.stages);
      mergedSleeps[mergedSleeps.length - 1] = {
        ...prev,
        startTs: prev.startTs,
        endTs: Math.max(prev.endTs, s.endTs),
        deepMin: prev.deepMin + s.deepMin,
        lightMin: prev.lightMin + s.lightMin,
        remMin: prev.remMin + s.remMin,
        awakeMin: prev.awakeMin + s.awakeMin + Math.round(gapSec / 60),
        stages: mergedStages,
      };
    } else {
      mergedSleeps.push({ ...s, stages: [...s.stages] });
    }
  }
  return mergedSleeps;
}

export async function ingestLifeBandPayload(
  store: Store,
  timeZone: string,
  payload: LifeBandHistoryPayload,
): Promise<void> {
  const maxTs = Math.floor(Date.now() / 1000) + 86_400;
  const validTs = (t: number) => Number.isFinite(t) && t >= 1_704_067_200 && t <= maxTs;
  const dirtyDays = new Set<string>();
  const touchDay = (ts: number) => {
    const d = localDay(ts, timeZone);
    dirtyDays.add(d);
    return d;
  };

  // 1. Heart rate samples
  const hrRows: HrSample[] = payload.hrSamples
    .filter((s) => validTs(s.ts) && s.bpm >= 30 && s.bpm <= 220)
    .map((s) => {
      touchDay(s.ts);
      return { ts: s.ts, bpm: Math.round(s.bpm) };
    });
  if (hrRows.length) await store.putHr(hrRows);

  // 2. HRV samples
  const hrvRows: HrvSample[] = payload.hrvSamples
    .filter((s) => validTs(s.ts) && s.ms >= 5 && s.ms <= 500)
    .map((s) => {
      touchDay(s.ts);
      return { ts: s.ts, ms: s.ms };
    });
  if (hrvRows.length) await store.putHrv(hrvRows);

  // 3. Steps + calories + distance
  const stepsByDay = new Map<string, { steps: number; calories: number; distanceM: number }>();
  const stepMinuteMap = new Map<number, number>();
  for (const rec of payload.stepRecords) {
    if (rec.steps <= 0 || !validTs(rec.startTs)) continue;
    const midTs = rec.endTs > rec.startTs ? rec.startTs + Math.floor((rec.endTs - rec.startTs) / 2) : rec.startTs;
    const day = touchDay(midTs);
    const prev = stepsByDay.get(day) ?? { steps: 0, calories: 0, distanceM: 0 };
    stepsByDay.set(day, {
      steps: prev.steps + rec.steps,
      calories: prev.calories + rec.caloriesKcal,
      distanceM: prev.distanceM + rec.distanceM,
    });
    const spanMin = Math.max(1, Math.min(1440, Math.round((rec.endTs - rec.startTs) / 60)));
    const perMin = Math.floor(rec.steps / spanMin);
    const rem = rec.steps - perMin * spanMin;
    const baseMinTs = Math.floor(rec.startTs / 60) * 60;
    for (let i = 0; i < spanMin; i++) {
      const v = perMin + (i === 0 ? rem : 0);
      if (v > 0) {
        const minTs = baseMinTs + i * 60;
        stepMinuteMap.set(minTs, Math.max(stepMinuteMap.get(minTs) ?? 0, v));
      }
    }
  }
  const today = localDay(Math.floor(Date.now() / 1000), timeZone);
  // Also include live today steps if higher, and reconcile stepMinutes so charts/strain match daily total
  if (snap.live.steps != null && snap.live.steps > 0) {
    const prev = stepsByDay.get(today);
    const liveSteps = snap.live.steps;
    if (!prev || liveSteps > prev.steps) {
      const delta = liveSteps - (prev?.steps ?? 0);
      if (delta > 0) {
        const curMinTs = Math.floor(Math.floor(Date.now() / 1000) / 60) * 60;
        stepMinuteMap.set(curMinTs, (stepMinuteMap.get(curMinTs) ?? 0) + delta);
      }
      stepsByDay.set(today, {
        steps: liveSteps,
        calories: snap.live.caloriesKcal ?? prev?.calories ?? 0,
        distanceM: snap.live.distanceM ?? prev?.distanceM ?? 0,
      });
      dirtyDays.add(today);
    }
  }
  const stepMinutes: StepsMinute[] = Array.from(stepMinuteMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([ts, v]) => ({ ts, v }));
  if (stepMinutes.length) await store.putSteps(stepMinutes);

  // 4. Sleep sessions: deduplicate overlaps, keep daytime/evening naps separate, and mark longest per day as main
  const mergedSleeps = mergeLifeBandSleeps(payload.sleepSessions, timeZone);

  // Group by wake day to pick the longest session as main (isMain: true) and others as naps (isMain: false)
  const byWakeDay = new Map<string, typeof mergedSleeps>();
  for (const s of mergedSleeps) {
    const wakeDay = touchDay(s.endTs);
    const list = byWakeDay.get(wakeDay) ?? [];
    list.push(s);
    byWakeDay.set(wakeDay, list);
  }

  const sessions: Session[] = [];
  const segments: Segment[] = [];
  for (const [wakeDay, list] of byWakeDay) {
    let mainIdx = 0;
    for (let i = 1; i < list.length; i++) {
      if (list[i].endTs - list[i].startTs > list[mainIdx].endTs - list[mainIdx].startTs) {
        mainIdx = i;
      }
    }
    list.forEach((s, idx) => {
      const id = `lb-sleep-${s.startTs}-${s.endTs}`;
      const inBedMin = Math.max(0, Math.round((s.endTs - s.startTs) / 60));

      // Normalize & de-overlap stage segments within [startTs, endTs]
      const cleanSegs: { startTs: number; endTs: number; stage: Stage }[] = [];
      let cursor = s.startTs;
      for (const raw of s.stages.slice().sort((a, b) => a.startTs - b.startTs)) {
        const segStart = Math.max(cursor, s.startTs, raw.startTs);
        const segEnd = Math.min(s.endTs, raw.endTs);
        if (segEnd > segStart) {
          cleanSegs.push({ startTs: segStart, endTs: segEnd, stage: mapStage(raw.stage) });
          cursor = segEnd;
        }
      }

      const stageSec = { deep: 0, light: 0, rem: 0, wake: 0 };
      for (const seg of cleanSegs) {
        const dur = seg.endTs - seg.startTs;
        if (seg.stage === "deep") stageSec.deep += dur;
        else if (seg.stage === "rem") stageSec.rem += dur;
        else if (seg.stage === "awake") stageSec.wake += dur;
        else stageSec.light += dur;
      }
      const segAsleepMin = Math.round((stageSec.deep + stageSec.light + stageSec.rem) / 60);
      const summaryAsleep = Math.min(inBedMin, s.deepMin + s.lightMin + s.remMin);
      const useStages = cleanSegs.length > 0 && (summaryAsleep === 0 || segAsleepMin >= summaryAsleep * 0.5);

      const deepMin = useStages ? Math.round(stageSec.deep / 60) : Math.min(inBedMin, s.deepMin);
      const remMin = useStages ? Math.round(stageSec.rem / 60) : Math.min(inBedMin - deepMin, s.remMin);
      const lightMin = useStages
        ? Math.round(stageSec.light / 60)
        : Math.min(Math.max(0, inBedMin - deepMin - remMin), s.lightMin);
      const awakeMin = useStages
        ? Math.min(inBedMin, Math.round(stageSec.wake / 60))
        : Math.min(Math.max(0, inBedMin - (deepMin + lightMin + remMin)), s.awakeMin);
      const asleepMin = Math.min(
        inBedMin,
        deepMin + lightMin + remMin > 0 ? deepMin + lightMin + remMin : Math.max(0, inBedMin - awakeMin),
      );
      if (asleepMin < 10) return;

      sessions.push({
        id,
        day: wakeDay,
        startTs: s.startTs,
        endTs: s.endTs,
        isMain: idx === mainIdx,
        processed: true,
        stagesStatus: useStages ? "SUCCEEDED" : null,
        asleepMin,
        awakeMin,
        deepMin,
        lightMin,
        remMin,
      });
      if (useStages) {
        for (const seg of cleanSegs) {
          segments.push({
            sessionId: id,
            startTs: seg.startTs,
            endTs: seg.endTs,
            stage: seg.stage,
          });
        }
      }
    });
  }
  if (sessions.length) {
    const newIds = new Set(sessions.map((s) => s.id));
    const touchedDays = new Set(sessions.map((s) => s.day));
    const staleIds = (await store.allSessions())
      .filter((s) => s.id.startsWith("lb-sleep-") && touchedDays.has(s.day) && !newIds.has(s.id))
      .map((s) => s.id);
    if (staleIds.length) await store.deleteSessions(staleIds);
    await store.upsertSessions(sessions, segments);
  }

  // 5. Blood pressure readings
  const nowSec = Math.floor(Date.now() / 1000);
  const bpRows: BloodPressureReading[] = payload.bpReadings.map((b) => ({
    id: `lb-bp-${b.ts}`,
    ts: b.ts,
    day: touchDay(b.ts),
    systolicMmhg: b.systolic,
    diastolicMmhg: b.diastolic,
    sourcePlatform: "life_band",
    sourceDevice: snap.device?.name ?? "LIFE BAND",
    quality: "direct",
    importedAt: nowSec,
  }));
  if (snap.live.systolicBp != null && snap.live.diastolicBp != null && snap.live.ts != null) {
    bpRows.push({
      id: `lb-bp-${snap.live.ts}`,
      ts: snap.live.ts,
      day: touchDay(snap.live.ts),
      systolicMmhg: snap.live.systolicBp,
      diastolicMmhg: snap.live.diastolicBp,
      sourcePlatform: "life_band",
      sourceDevice: snap.device?.name ?? "LIFE BAND",
      quality: "direct",
      importedAt: nowSec,
    });
  }
  if (bpRows.length) await store.upsertBloodPressure(bpRows);

  // 6. Daily Metrics (SpO2, Temp, Resp, HRV, Steps, Calories)
  const existing = new Map((await store.allMetrics()).map((m) => [m.day, m]));
  const metricByDay = new Map<string, Metrics>();
  const getDayMetrics = (day: string) => {
    let m = metricByDay.get(day);
    if (!m) {
      m = existing.get(day) ? { ...existing.get(day)! } : emptyMetrics(day);
      metricByDay.set(day, m);
    }
    return m;
  };

  const dailyValues: DailyValue[] = [];
  for (const [day, totals] of stepsByDay) {
    const m = getDayMetrics(day);
    m.steps = day === today ? Math.max(m.steps ?? 0, totals.steps) : totals.steps;
    if (totals.calories > 0) m.calories = totals.calories;
    if (totals.distanceM > 0) dailyValues.push({ day, key: "distance_m", value: totals.distanceM });
  }

  for (const r of payload.spo2Readings) {
    const day = touchDay(r.ts);
    getDayMetrics(day).spo2Pct = r.value;
  }
  for (const r of payload.tempReadings) {
    const day = touchDay(r.ts);
    getDayMetrics(day).nightlyTempC = r.valueC;
  }
  for (const r of payload.respReadings) {
    const day = touchDay(r.ts);
    getDayMetrics(day).respBpm = r.bpm;
  }
  for (const r of payload.hrvSamples) {
    const day = touchDay(r.ts);
    getDayMetrics(day).hrvMs = r.ms;
  }

  // Derive daily resting HR (rhrBpm) from overnight sleep HR (or 10th percentile of day's HR) when missing
  if (hrRows.length > 0) {
    const mainByDay = new Map(sessions.filter((s) => s.isMain).map((s) => [s.day, s]));
    const hrByDay = new Map<string, HrSample[]>();
    for (const r of hrRows) {
      const d = localDay(r.ts, timeZone);
      const list = hrByDay.get(d) ?? [];
      list.push(r);
      hrByDay.set(d, list);
    }
    for (const [day, dayHrs] of hrByDay) {
      const m = getDayMetrics(day);
      if (m.rhrBpm != null) continue;
      const mainSleep = mainByDay.get(day);
      const sleepHrs = mainSleep
        ? hrRows.filter((r) => r.ts >= mainSleep.startTs && r.ts <= mainSleep.endTs).map((r) => r.bpm)
        : [];
      const pool = (sleepHrs.length >= 3 ? sleepHrs : dayHrs.map((r) => r.bpm)).slice().sort((a, b) => a - b);
      if (pool.length > 0) {
        const idx = Math.max(0, Math.floor(pool.length * 0.1));
        m.rhrBpm = pool[idx];
      }
    }
  }

  if (metricByDay.size > 0) await store.upsertMetrics([...metricByDay.values()]);
  if (dailyValues.length > 0) await store.upsertDailyValues(dailyValues);
  if (dirtyDays.size > 0) await store.markIntradayDirty([...dirtyDays]);
  await updateSyncStateWithDays(store, nowSec, [...metricByDay.keys(), ...dirtyDays]);
}
