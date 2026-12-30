// Pulse's native Bluetooth helper (android/…/PulseBtModule.kt):
// - bondedDevices / openApp
// - Life Band (HealthWear / Yucheng BLE) driver: scan, connect, live telemetry, on-demand measurements, history sync.
// Safe to call anywhere: without the native module (tests, web) functions return empty/false/no-op.
import { requireOptionalNativeModule } from "expo";

export type EventSubscription = { remove(): void };

export type LifeBandFoundEvent = { address: string; name: string; rssi: number };
export type LifeBandScanStateEvent = { scanning: boolean };
export type LifeBandStateEvent = {
  connected: boolean;
  connecting: boolean;
  address: string | null;
  name: string | null;
  batteryPct: number | null;
  firmware: string | null;
};
export type LifeBandLiveEvent = {
  ts: number;
  hr?: number | null;
  systolicBp?: number | null;
  diastolicBp?: number | null;
  spo2?: number | null;
  tempC?: number | null;
  respBpm?: number | null;
  hrvMs?: number | null;
  stress?: number | null;
  steps?: number | null;
  distanceM?: number | null;
  caloriesKcal?: number | null;
  batteryPct?: number | null;
  rrMs?: number | null;
};
export type LifeBandMeasurementEvent = { status: string | null; activeType: string | null };
export type LifeBandHistoryStatusEvent = { syncing: boolean; message: string };

export type LifeBandHistoryPayload = {
  records: number;
  hrSamples: { ts: number; bpm: number }[];
  hrvSamples: { ts: number; ms: number }[];
  stepRecords: { startTs: number; endTs: number; steps: number; distanceM: number; caloriesKcal: number }[];
  sleepSessions: {
    startTs: number;
    endTs: number;
    deepMin: number;
    lightMin: number;
    remMin: number;
    awakeMin: number;
    stages: { stage: string; startTs: number; endTs: number }[];
  }[];
  bpReadings: { ts: number; systolic: number; diastolic: number }[];
  spo2Readings: { ts: number; value: number }[];
  tempReadings: { ts: number; valueC: number }[];
  respReadings: { ts: number; bpm: number }[];
  stressReadings: { ts: number; value: number }[];
};

export type LifeBandMeasureType = "hr" | "bp" | "spo2" | "resp" | "temp" | "stress";

type LifeBandEvents = {
  onLifeBandFound: (e: LifeBandFoundEvent) => void;
  onLifeBandScanState: (e: LifeBandScanStateEvent) => void;
  onLifeBandState: (e: LifeBandStateEvent) => void;
  onLifeBandLive: (e: LifeBandLiveEvent) => void;
  onLifeBandMeasurement: (e: LifeBandMeasurementEvent) => void;
  onLifeBandHistoryStatus: (e: LifeBandHistoryStatusEvent) => void;
  onLifeBandBackgroundSync: (e: LifeBandHistoryPayload) => void;
};

type Native = {
  bondedDevices(): { id: string; name: string | null }[];
  openApp(pkg: string): boolean;
  lifeBandScan(): boolean;
  lifeBandStopScan(): void;
  lifeBandConnect(address: string, name?: string | null): void;
  lifeBandDisconnect(): void;
  lifeBandState(): LifeBandStateEvent & { scanning: boolean; syncing: boolean };
  lifeBandStartLive(): void;
  lifeBandStopLive(): void;
  lifeBandPollSteps(): void;
  lifeBandSilenceReminders(): void;
  lifeBandSetVibrationConfig(
    masterEnabled: boolean,
    sedentaryEnabled: boolean,
    sedentaryIntervalMin: number,
    sedentaryStartHour: number,
    sedentaryEndHour: number,
    antiLoseEnabled: boolean,
    hrAlarmEnabled: boolean,
    hrAlarmBpm: number,
  ): void;
  lifeBandFindBand(enable: boolean, count: number): void;
  lifeBandSetAlarm(enable: boolean, hour: number, min: number): void;
  lifeBandSetDnd(enable: boolean, startHour: number, startMin: number, endHour: number, endMin: number): void;
  lifeBandSetStepGoal(steps: number): void;
  lifeBandMeasure(type: string): void;
  lifeBandStopMeasure(): void;
  lifeBandSyncHistory(): Promise<LifeBandHistoryPayload>;
  addListener?<K extends keyof LifeBandEvents>(eventName: K, listener: LifeBandEvents[K]): EventSubscription;
};

const native = requireOptionalNativeModule<Native>("PulseBt");

export const lifeBandNativeAvailable = native != null;

/** LE devices paired with this phone, as { id: Bluetooth address, name }. */
export function bondedDevices(): { id: string; name: string | null }[] {
  try {
    return native?.bondedDevices() ?? [];
  } catch {
    return [];
  }
}

/** Opens the app with this package; false when it isn't installed or can't open. */
export function openApp(pkg: string): boolean {
  try {
    return native?.openApp(pkg) ?? false;
  } catch {
    return false;
  }
}

export function lifeBandScan(): boolean {
  try {
    return native?.lifeBandScan() ?? false;
  } catch {
    return false;
  }
}

export function lifeBandStopScan(): void {
  try {
    native?.lifeBandStopScan();
  } catch {
    // ignore
  }
}

export function lifeBandConnect(address: string, name?: string | null): void {
  try {
    native?.lifeBandConnect(address, name ?? null);
  } catch {
    // ignore
  }
}

export function lifeBandDisconnect(): void {
  try {
    native?.lifeBandDisconnect();
  } catch {
    // ignore
  }
}

export function lifeBandState(): (LifeBandStateEvent & { scanning: boolean; syncing: boolean }) | null {
  try {
    return native?.lifeBandState() ?? null;
  } catch {
    return null;
  }
}

export function lifeBandStartLive(): void {
  try {
    native?.lifeBandStartLive();
  } catch {
    // ignore
  }
}

export function lifeBandStopLive(): void {
  try {
    native?.lifeBandStopLive();
  } catch {
    // ignore
  }
}

export function lifeBandPollSteps(): void {
  try {
    native?.lifeBandPollSteps();
  } catch {
    // ignore
  }
}

export function lifeBandSilenceReminders(): void {
  try {
    native?.lifeBandSilenceReminders();
  } catch {
    // ignore
  }
}

export function lifeBandSetVibrationConfig(opts: {
  masterEnabled: boolean;
  sedentaryEnabled: boolean;
  sedentaryIntervalMin: number;
  sedentaryStartHour: number;
  sedentaryEndHour: number;
  antiLoseEnabled: boolean;
  hrAlarmEnabled: boolean;
  hrAlarmBpm: number;
}): void {
  try {
    native?.lifeBandSetVibrationConfig(
      opts.masterEnabled,
      opts.sedentaryEnabled,
      opts.sedentaryIntervalMin,
      opts.sedentaryStartHour,
      opts.sedentaryEndHour,
      opts.antiLoseEnabled,
      opts.hrAlarmEnabled,
      opts.hrAlarmBpm,
    );
  } catch {
    // ignore
  }
}

export function lifeBandFindBand(enable = true, count = 5): void {
  try {
    native?.lifeBandFindBand(enable, count);
  } catch {
    // ignore
  }
}

export function lifeBandSetAlarm(enable: boolean, hour: number, min: number): void {
  try {
    native?.lifeBandSetAlarm(enable, hour, min);
  } catch {
    // ignore
  }
}

export function lifeBandSetDnd(enable: boolean, startHour = 23, startMin = 0, endHour = 7, endMin = 0): void {
  try {
    native?.lifeBandSetDnd(enable, startHour, startMin, endHour, endMin);
  } catch {
    // ignore
  }
}

export function lifeBandSetStepGoal(steps: number): void {
  try {
    native?.lifeBandSetStepGoal(steps);
  } catch {
    // ignore
  }
}

export function lifeBandMeasure(type: LifeBandMeasureType): void {
  try {
    native?.lifeBandMeasure(type);
  } catch {
    // ignore
  }
}

export function lifeBandStopMeasure(): void {
  try {
    native?.lifeBandStopMeasure();
  } catch {
    // ignore
  }
}

export async function lifeBandSyncHistory(): Promise<LifeBandHistoryPayload> {
  if (!native) throw new Error("PulseBt native module unavailable");
  return native.lifeBandSyncHistory();
}

export function addLifeBandListener<K extends keyof LifeBandEvents>(
  eventName: K,
  listener: LifeBandEvents[K],
): EventSubscription | null {
  try {
    return native?.addListener?.(eventName, listener) ?? null;
  } catch {
    return null;
  }
}
