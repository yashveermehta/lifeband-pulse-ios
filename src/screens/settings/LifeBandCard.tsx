import { useSyncExternalStore } from "react";
import { ActivityIndicator, View } from "react-native";
import { BatteryMedium, Bluetooth, RefreshCw, Watch } from "lucide-react-native";
import { lifeBand } from "@/health/lifeBand";
import { MISSING } from "@/lib/format";
import { appState, connectLifeBand, refresh, useApp } from "@/state/app";
import type { LifeBandMeasureType } from "../../../modules/pulse-bt";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/cn";
import { haptic } from "@/ui/haptics";
import { Icon } from "@/ui/Icon";
import { Press } from "@/ui/Press";
import { SectionShell } from "@/ui/shells/SectionShell";
import { Text } from "@/ui/Text";
import { toast } from "@/ui/Toast";
import { useTheme } from "@/ui/theme";
import { BODY, HINT, ROW, ROW_LABEL, ROW_RULE, ROW_VALUE, Switch } from "./controls";

const MEASURES: { key: LifeBandMeasureType; label: string }[] = [
  { key: "hr", label: "HR" },
  { key: "bp", label: "BP" },
  { key: "spo2", label: "SpO₂" },
  { key: "temp", label: "Temp" },
  { key: "stress", label: "Stress" },
];

export function LifeBandCard() {
  const lb = useSyncExternalStore(lifeBand.subscribe, lifeBand.getSnapshot, lifeBand.getSnapshot);
  const source = useApp((s) => s.source);
  const appSyncing = useApp((s) => s.status === "syncing");
  const { c } = useTheme();

  if (!lb.available) return null;

  const statusText = lb.connected
    ? "Connected"
    : lb.connecting
      ? "Connecting…"
      : lb.scanning
        ? "Scanning…"
        : "Disconnected";

  const statusTone = lb.connected
    ? "text-optimal-text"
    : lb.connecting || lb.scanning
      ? "text-warning-text"
      : "text-muted-foreground";

  const bpText =
    lb.live.systolicBp != null && lb.live.diastolicBp != null
      ? `${lb.live.systolicBp}/${lb.live.diastolicBp} mmHg`
      : MISSING;

  return (
    <SectionShell variant="card" title="Life Band (Direct BLE)">
      <View>
        <View className={ROW}>
          <Text className={ROW_LABEL}>Status</Text>
          <Text className={cn(ROW_VALUE, statusTone)}>{statusText}</Text>
        </View>
        <View className={cn(ROW, ROW_RULE)}>
          <Text className={ROW_LABEL}>Band</Text>
          <Text className={ROW_VALUE}>{lb.device?.name ?? lb.remembered?.name ?? "None"}</Text>
        </View>
        {lb.batteryPct !== null && (
          <View className={cn(ROW, ROW_RULE)}>
            <View className="flex-row items-center gap-1.5">
              <Icon icon={BatteryMedium} size={16} tone="muted-foreground" strokeWidth={2} />
              <Text className={ROW_LABEL}>Battery</Text>
            </View>
            <Text className={ROW_VALUE}>{`${lb.batteryPct}%`}</Text>
          </View>
        )}
        {!!lb.firmware && (
          <View className={cn(ROW, ROW_RULE)}>
            <Text className={ROW_LABEL}>Firmware</Text>
            <Text className={ROW_VALUE}>{lb.firmware}</Text>
          </View>
        )}
      </View>

      {lb.connected && (
        <View className="mt-4 rounded-xl bg-foreground/[0.04] p-3.5">
          <View className="flex-row flex-wrap gap-y-3">
            <View className="w-1/3">
              <Text className={HINT}>Heart Rate</Text>
              <Text className="font-numeric text-[17px] font-bold">{lb.live.hr != null ? `${lb.live.hr} bpm` : MISSING}</Text>
            </View>
            <View className="w-1/3">
              <Text className={HINT}>Blood Pressure</Text>
              <Text className="font-numeric text-[17px] font-bold">{bpText}</Text>
            </View>
            <View className="w-1/3">
              <Text className={HINT}>SpO₂</Text>
              <Text className="font-numeric text-[17px] font-bold">{lb.live.spo2 != null ? `${lb.live.spo2}%` : MISSING}</Text>
            </View>
            <View className="w-1/3">
              <Text className={HINT}>Steps</Text>
              <Text className="font-numeric text-[17px] font-bold">{lb.live.steps != null ? String(lb.live.steps) : MISSING}</Text>
            </View>
            <View className="w-1/3">
              <Text className={HINT}>Temp</Text>
              <Text className="font-numeric text-[17px] font-bold">{lb.live.tempC != null ? `${lb.live.tempC.toFixed(1)} °C` : MISSING}</Text>
            </View>
            <View className="w-1/3">
              <Text className={HINT}>HRV / Stress</Text>
              <Text className="font-numeric text-[17px] font-bold">
                {lb.live.hrvMs != null ? `${lb.live.hrvMs} ms` : lb.live.stress != null ? String(Math.round(lb.live.stress)) : MISSING}
              </Text>
            </View>
          </View>

          <View className="mt-3 mb-1.5 flex-row items-center justify-between">
            <Text className={HINT}>Measure now</Text>
            <Press
              onPress={() => {
                haptic.tap();
                if (lb.activeMeasurement) lifeBand.stopMeasure();
                else lifeBand.measureAll();
              }}
              className="rounded-lg border border-primary bg-primary/15 px-3 py-1"
            >
              <Text className="text-[12px] font-bold uppercase tracking-[0.06em]">
                {lb.activeMeasurement ? "Stop" : "Measure All"}
              </Text>
            </Press>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {MEASURES.map((m) => {
              const active = lb.activeMeasurement === m.key || (m.key === "bp" && lb.activeMeasurement === "blood_pressure");
              return (
                <Press
                  key={m.key}
                  onPress={() => {
                    haptic.tap();
                    if (active) lifeBand.stopMeasure();
                    else lifeBand.measure(m.key);
                  }}
                  className={cn(
                    "rounded-lg border px-3 py-1.5",
                    active ? "border-primary bg-primary/15" : "border-border bg-background",
                  )}
                >
                  <Text className="text-[13px] font-semibold">{m.label}</Text>
                </Press>
              );
            })}
          </View>
          {!!lb.measurementStatus && <Text className={cn(HINT, "mt-2")}>{lb.measurementStatus}</Text>}
        </View>
      )}

      {!!lb.syncMessage && (
        <Text className={cn(HINT, "mt-3")}>{lb.syncMessage}</Text>
      )}
      {!!lb.error && (
        <Text accessibilityRole="alert" className="mt-2 text-[13px] font-semibold text-recovery-red-text">
          {lb.error}
        </Text>
      )}

      {lb.scanning && (
        <View className="mt-3 flex-row items-center gap-2.5">
          <ActivityIndicator size="small" color={c["recovery-red"]} />
          <Text className={BODY}>Scanning for Life Band…</Text>
        </View>
      )}

      {!lb.connected && lb.found.length > 0 && (
        <View className="mt-3 border-t border-border">
          {lb.found.map((d, i) => (
            <Press
              key={d.address}
              onPress={() => {
                haptic.tap();
                void connectLifeBand(d.address, d.name);
              }}
              className={cn("min-h-13 flex-row items-center gap-3 py-2", i > 0 && ROW_RULE)}
            >
              <Icon icon={Watch} size={18} tone="recovery-red-text" strokeWidth={2} />
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold">{d.name ?? "Life Band"}</Text>
                <Text className={HINT}>{`${d.address} · ${d.rssi} dBm`}</Text>
              </View>
              <Text className="text-xs font-bold uppercase tracking-[0.1em] text-foreground-secondary">Connect</Text>
            </Press>
          ))}
        </View>
      )}

      <View className="mt-4 gap-2">
        {lb.connected ? (
          <>
            <Button
              disabled={lb.syncing || appSyncing}
              onPress={async () => {
                haptic.tap();
                if (source !== "life_band") {
                  await connectLifeBand(lb.device?.address, lb.device?.name);
                } else {
                  await refresh();
                }
                const err = appState().error;
                if (err) toast.error(err);
                else toast.success("Life Band synced");
              }}
            >
              <Icon icon={RefreshCw} size={16} tone="primary-foreground" strokeWidth={2.25} />
              <Text className="text-[13px] font-bold uppercase tracking-[0.1em] text-primary-foreground">
                {lb.syncing || appSyncing ? "Syncing band…" : "Sync band to Pulse"}
              </Text>
            </Button>
            <Button
              variant="secondary"
              onPress={() => {
                haptic.tap();
                lifeBand.findBand();
                toast.success("Buzzing your Life Band");
              }}
            >
              Find my band
            </Button>
            <Button variant="secondary" onPress={() => lifeBand.disconnect()}>
              Disconnect
            </Button>
          </>
        ) : lb.connecting ? (
          <Button variant="secondary" onPress={() => lifeBand.disconnect()}>
            Cancel
          </Button>
        ) : (
          <View className="flex-row gap-2">
            {lb.remembered && (
              <Button
                className="flex-1"
                onPress={() => {
                  haptic.tap();
                  void connectLifeBand(lb.remembered!.address, lb.remembered!.name);
                }}
              >
                Reconnect
              </Button>
            )}
            <Button
              variant={lb.remembered ? "secondary" : undefined}
              className="flex-1"
              onPress={() => {
                haptic.tap();
                if (lb.scanning) lifeBand.stopScan();
                else void lifeBand.scan();
              }}
            >
              <Icon icon={Bluetooth} size={16} tone={lb.remembered ? "secondary-foreground" : "primary-foreground"} strokeWidth={2} />
              <Text className={cn("text-[13px] font-bold uppercase tracking-[0.1em]", lb.remembered ? "text-secondary-foreground" : "text-primary-foreground")}>
                {lb.scanning ? "Stop scan" : "Scan for Life Band"}
              </Text>
            </Button>
          </View>
        )}
        <View className="mt-2 rounded-xl bg-foreground/[0.04] p-3.5">
              <Text className="mb-2 text-[13px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Vibration & Alert Controls</Text>
              {!lb.connected && (
                <Text className={cn(HINT, "mb-2")}>Band disconnected — changes are saved and applied as soon as it reconnects.</Text>
              )}
              <View className={ROW}>
                <View className="min-w-0 flex-1">
                  <Text className={ROW_LABEL}>Band Vibrations</Text>
                  <Text className={HINT}>
                    {lb.prefs.masterVibrationEnabled ? "Enabled — customize alerts below" : "All automatic band alerts are OFF"}
                  </Text>
                </View>
                <Switch
                  label="Band Vibrations"
                  value={lb.prefs.masterVibrationEnabled}
                  onValueChange={(v) => {
                    void lifeBand.updatePrefs({ masterVibrationEnabled: v });
                    toast.success(v ? "Band vibrations enabled" : "All band vibrations turned OFF");
                  }}
                />
              </View>
              {lb.prefs.masterVibrationEnabled && (
                <>
                  <View className={cn(ROW, ROW_RULE)}>
                    <View className="min-w-0 flex-1">
                      <Text className={ROW_LABEL}>Sedentary Reminder</Text>
                      <Text className={HINT}>{`Every ${lb.prefs.sedentaryIntervalMin}m (${String(lb.prefs.sedentaryStartHour).padStart(2, "0")}:00–${String(lb.prefs.sedentaryEndHour).padStart(2, "0")}:00)`}</Text>
                    </View>
                    <Switch
                      label="Sedentary Reminder"
                      value={lb.prefs.sedentaryReminder}
                      onValueChange={(v) => void lifeBand.updatePrefs({ sedentaryReminder: v })}
                    />
                  </View>
                  {lb.prefs.sedentaryReminder && (
                    <View className="flex-row gap-2 pb-2">
                      {[30, 45, 60].map((mins) => (
                        <Press
                          key={mins}
                          onPress={() => void lifeBand.updatePrefs({ sedentaryIntervalMin: mins })}
                          className={cn(
                            "flex-1 items-center rounded-lg border py-1",
                            lb.prefs.sedentaryIntervalMin === mins ? "border-primary bg-primary/15" : "border-border bg-background",
                          )}
                        >
                          <Text className="text-[12px] font-bold">{`${mins}m`}</Text>
                        </Press>
                      ))}
                    </View>
                  )}
                  <View className={cn(ROW, ROW_RULE)}>
                    <View className="min-w-0 flex-1">
                      <Text className={ROW_LABEL}>Disconnect / Anti-Lost</Text>
                      <Text className={HINT}>Vibrate if band disconnects from phone</Text>
                    </View>
                    <Switch
                      label="Disconnect Alert"
                      value={lb.prefs.antiLostAlert}
                      onValueChange={(v) => void lifeBand.updatePrefs({ antiLostAlert: v })}
                    />
                  </View>
                  <View className={cn(ROW, ROW_RULE)}>
                    <View className="min-w-0 flex-1">
                      <Text className={ROW_LABEL}>{`Band HR Alarm (${lb.prefs.hrAlarmBpm}+ bpm)`}</Text>
                      <Text className={HINT}>Hardware alert if heart rate exceeds limit</Text>
                    </View>
                    <View className="flex-row items-center gap-1.5">
                      <Press
                        onPress={() => void lifeBand.updatePrefs({ hrAlarmBpm: Math.max(100, lb.prefs.hrAlarmBpm - 10) })}
                        className="rounded-md border border-border px-2 py-1"
                      >
                        <Text className="text-[12px] font-bold">-10</Text>
                      </Press>
                      <Press
                        onPress={() => void lifeBand.updatePrefs({ hrAlarmBpm: Math.min(220, lb.prefs.hrAlarmBpm + 10) })}
                        className="rounded-md border border-border px-2 py-1"
                      >
                        <Text className="text-[12px] font-bold">+10</Text>
                      </Press>
                      <Switch
                        label="Band HR Alarm"
                        value={lb.prefs.hrAlarm}
                        onValueChange={(v) => void lifeBand.updatePrefs({ hrAlarm: v })}
                      />
                    </View>
                  </View>
                </>
              )}
              <View className={cn(ROW, ROW_RULE)}>
                <View className="min-w-0 flex-1">
                  <Text className={ROW_LABEL}>Silent Wake Alarm</Text>
                  <Text className={HINT}>{`${String(lb.prefs.alarmHour).padStart(2, "0")}:${String(lb.prefs.alarmMin).padStart(2, "0")} daily`}</Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <Press
                    onPress={() => {
                      const total = (lb.prefs.alarmHour * 60 + lb.prefs.alarmMin - 15 + 1440) % 1440;
                      void lifeBand.updatePrefs({ alarmHour: Math.floor(total / 60), alarmMin: total % 60 });
                    }}
                    className="rounded-md border border-border px-2 py-1"
                  >
                    <Text className="text-[12px] font-bold">-15m</Text>
                  </Press>
                  <Press
                    onPress={() => {
                      const total = (lb.prefs.alarmHour * 60 + lb.prefs.alarmMin + 15) % 1440;
                      void lifeBand.updatePrefs({ alarmHour: Math.floor(total / 60), alarmMin: total % 60 });
                    }}
                    className="rounded-md border border-border px-2 py-1"
                  >
                    <Text className="text-[12px] font-bold">+15m</Text>
                  </Press>
                  <Switch
                    label="Silent Wake Alarm"
                    value={lb.prefs.alarmEnabled}
                    onValueChange={(v) => void lifeBand.updatePrefs({ alarmEnabled: v })}
                  />
                </View>
              </View>
              <View className={cn(ROW, ROW_RULE)}>
                <View className="min-w-0 flex-1">
                  <Text className={ROW_LABEL}>
                    {`Quiet Hours (${String(lb.prefs.dndStartHour).padStart(2, "0")}:00–${String(lb.prefs.dndEndHour).padStart(2, "0")}:00)`}
                  </Text>
                  <Text className={HINT}>Automatically silence vibrations during this window</Text>
                </View>
                <Switch
                  label="Quiet Hours"
                  value={lb.prefs.dndEnabled}
                  onValueChange={(v) => void lifeBand.updatePrefs({ dndEnabled: v })}
                />
              </View>
              {lb.prefs.dndEnabled && (
                <View className="flex-row items-center justify-between gap-2 pb-2">
                  <View className="flex-row items-center gap-1.5">
                    <Text className={HINT}>Start:</Text>
                    <Press
                      onPress={() => void lifeBand.updatePrefs({ dndStartHour: (lb.prefs.dndStartHour + 23) % 24 })}
                      className="rounded-md border border-border px-2 py-0.5"
                    >
                      <Text className="text-[12px] font-bold">-1h</Text>
                    </Press>
                    <Text className="text-[12px] font-bold">{`${String(lb.prefs.dndStartHour).padStart(2, "0")}:00`}</Text>
                    <Press
                      onPress={() => void lifeBand.updatePrefs({ dndStartHour: (lb.prefs.dndStartHour + 1) % 24 })}
                      className="rounded-md border border-border px-2 py-0.5"
                    >
                      <Text className="text-[12px] font-bold">+1h</Text>
                    </Press>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <Text className={HINT}>End:</Text>
                    <Press
                      onPress={() => void lifeBand.updatePrefs({ dndEndHour: (lb.prefs.dndEndHour + 23) % 24 })}
                      className="rounded-md border border-border px-2 py-0.5"
                    >
                      <Text className="text-[12px] font-bold">-1h</Text>
                    </Press>
                    <Text className="text-[12px] font-bold">{`${String(lb.prefs.dndEndHour).padStart(2, "0")}:00`}</Text>
                    <Press
                      onPress={() => void lifeBand.updatePrefs({ dndEndHour: (lb.prefs.dndEndHour + 1) % 24 })}
                      className="rounded-md border border-border px-2 py-0.5"
                    >
                      <Text className="text-[12px] font-bold">+1h</Text>
                    </Press>
                  </View>
                </View>
              )}
              <View className={cn(ROW, ROW_RULE)}>
                <View className="min-w-0 flex-1">
                  <Text className={ROW_LABEL}>High-HR Buzz ({lb.prefs.hrZoneBpm}+ bpm)</Text>
                  <Text className={HINT}>Buzz band once when live HR spikes</Text>
                </View>
                <Switch
                  label="High-HR Buzz"
                  value={lb.prefs.hrZoneAlert}
                  onValueChange={(v) => void lifeBand.updatePrefs({ hrZoneAlert: v })}
                />
              </View>
              <View className={cn(ROW_RULE, "pt-2.5")}>
                <Text className={ROW_LABEL}>Daily Step Goal</Text>
                <View className="mt-2 flex-row gap-2">
                  {[5000, 8000, 10000, 12000].map((g) => (
                    <Press
                      key={g}
                      onPress={() => {
                        haptic.tap();
                        void lifeBand.updatePrefs({ stepGoal: g });
                        toast.success(`Step goal set to ${g.toLocaleString()}`);
                      }}
                      className={cn(
                        "flex-1 items-center rounded-lg border py-1.5",
                        lb.prefs.stepGoal === g ? "border-primary bg-primary/15" : "border-border bg-background",
                      )}
                    >
                      <Text className="text-[12px] font-bold">{`${g / 1000}k`}</Text>
                    </Press>
                  ))}
                </View>
              </View>
            </View>
        {lb.remembered && (
          <Button variant="outline" textClassName="text-recovery-red-text" onPress={() => void lifeBand.forget()}>
            Forget Life Band
          </Button>
        )}
      </View>
    </SectionShell>
  );
}
