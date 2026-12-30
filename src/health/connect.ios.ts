// iOS stub for Health Connect wrapper. On iOS, Pulse reads directly from Life Band over CoreBluetooth
// (`modules/pulse-bt/ios`) instead of Android Health Connect.
export const READ_TYPES = [
  "SleepSession",
  "HeartRate",
  "RestingHeartRate",
  "HeartRateVariabilityRmssd",
  "RespiratoryRate",
  "OxygenSaturation",
  "SkinTemperature",
  "Steps",
  "Distance",
  "ExerciseSession",
  "TotalCaloriesBurned",
  "ActiveCaloriesBurned",
  "Vo2Max",
  "Weight",
  "BodyFat",
  "LeanBodyMass",
  "FloorsClimbed",
  "ElevationGained",
  "Hydration",
  "Nutrition",
  "BloodGlucose",
  "BloodPressure",
  "BodyTemperature",
  "MenstruationPeriod",
  "MenstruationFlow",
  "IntermenstrualBleeding",
  "OvulationTest",
] as const;

export type ReadType = (typeof READ_TYPES)[number];
export type Availability = "available" | "update_required" | "unavailable";

export async function availability(): Promise<Availability> {
  return "unavailable";
}

export async function ensureInitialized(): Promise<boolean> {
  return false;
}

export type PermissionState = {
  granted: ReadType[];
  missing: ReadType[];
  history: boolean;
  background: boolean;
  writeExercise: boolean;
  /** True when none of the core permissions are granted. */
  none: boolean;
};

const EMPTY_PERMS: PermissionState = {
  granted: [],
  missing: [...READ_TYPES],
  history: false,
  background: false,
  writeExercise: false,
  none: true,
};

export async function permissionState(): Promise<PermissionState> {
  return EMPTY_PERMS;
}

export async function askPermissions(): Promise<PermissionState> {
  return EMPTY_PERMS;
}

export async function askBackgroundPermission(): Promise<PermissionState> {
  return EMPTY_PERMS;
}

export async function openHealthConnectSettings(): Promise<void> {}

export async function exerciseWriteAllowed(_ask: boolean): Promise<boolean> {
  return false;
}

export async function saveExercise(_w: {
  clientRecordId: string;
  start: number;
  end: number;
  exerciseType: number;
  title: string;
}): Promise<string | null> {
  return null;
}

export async function deleteExercise(_id: string): Promise<void> {}

export type Range = { start: Date; end: Date };

export const isReadRefused = (_e: unknown) => false;
export const isQuotaExceeded = (_e: unknown) => false;
export const skippedWarning = (type: ReadType) => `skipped_records:${type}`;
export const skippedTypes = (warnings: readonly string[]) => READ_TYPES.filter((t) => warnings.includes(skippedWarning(t)));

export type ReadOptions = {
  signal?: AbortSignal;
};

export async function readAll<T extends ReadType>(_type: T, _range: Range, _opts: ReadOptions = {}): Promise<never[]> {
  return [];
}
