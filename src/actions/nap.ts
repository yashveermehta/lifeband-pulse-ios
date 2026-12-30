// Manual nap logging: saves a nap session (isMain: false) directly into the Store so Sleep Debt, Sleep Need,
// Energy Bank, Home and Activities all count it even when a band misses a daytime or evening nap.
import type { Session } from "@/data/types";
import { i18n } from "@/i18n/config";
import { addDays, fromWall, localDay } from "@/lib/time";
import { type ActionCtx, type ActionResult, isDay } from "./journal";

export const MANUAL_NAP_PREFIX = "manual-nap-";
export const isManualNap = (id: string): boolean => id.startsWith(MANUAL_NAP_PREFIX);

const MIN_NAP_MIN = 10;
const MAX_NAP_MIN = 240;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Logs a manual nap ending on `day`. If `startTime >= endTime`, start is treated as the evening before. */
export async function logNap(
  ctx: ActionCtx,
  input: { day: string; startTime: string; endTime: string },
): Promise<ActionResult<Session>> {
  const { day, startTime, endTime } = input;
  if (!isDay(day) || !HHMM.test(startTime) || !HHMM.test(endTime)) {
    return { ok: false, error: i18n.t("sleep:nap.invalidTime") };
  }
  const endTs = fromWall(`${day}T${endTime}`, ctx.timeZone);
  const startDay = startTime < endTime ? day : addDays(day, -1);
  const startTs = fromWall(`${startDay}T${startTime}`, ctx.timeZone);
  const asleepMin = Math.round((endTs - startTs) / 60);
  if (asleepMin < MIN_NAP_MIN || asleepMin > MAX_NAP_MIN) {
    return { ok: false, error: i18n.t("sleep:nap.invalidDuration") };
  }

  const wakeDay = localDay(endTs, ctx.timeZone);
  const id = `${MANUAL_NAP_PREFIX}${startTs}-${endTs}`;
  const session: Session = {
    id,
    day: wakeDay,
    startTs,
    endTs,
    isMain: false,
    processed: true,
    stagesStatus: null,
    asleepMin,
    awakeMin: 0,
    deepMin: 0,
    lightMin: 0,
    remMin: 0,
  };

  await ctx.store.upsertSessions([session], []);
  const dirtyDays = startDay === wakeDay ? [wakeDay] : [startDay, wakeDay];
  await ctx.store.markIntradayDirty(dirtyDays);
  await ctx.store.putCheckpoint(null);

  const sync = await ctx.store.getSyncState();
  const earliest = dirtyDays[0];
  const nextFirst = sync.firstDay && sync.firstDay < earliest ? sync.firstDay : earliest;
  if (nextFirst !== sync.firstDay) {
    await ctx.store.setSyncState({ firstDay: nextFirst });
  }

  return { ok: true, data: session };
}

/** Deletes a manually logged nap (`manual-nap-*`). Band/Health Connect naps cannot be deleted here. */
export async function deleteManualNap(ctx: ActionCtx, id: string): Promise<ActionResult<{ day: string }>> {
  if (!isManualNap(id)) {
    return { ok: false, error: i18n.t("sleep:nap.notFound") };
  }
  const existing = (await ctx.store.allSessions()).find((s) => s.id === id);
  if (!existing) {
    return { ok: false, error: i18n.t("sleep:nap.notFound") };
  }
  await ctx.store.deleteSessions([id]);
  await ctx.store.markIntradayDirty([existing.day]);
  await ctx.store.putCheckpoint(null);
  return { ok: true, data: { day: existing.day } };
}
