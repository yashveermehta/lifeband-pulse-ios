import { useEffect, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, View } from "react-native";
import { Activity, Droplet, Footprints, Gauge, Heart, Stethoscope, Thermometer } from "lucide-react-native";
import { lifeBand } from "@/health/lifeBand";
import { MISSING } from "@/lib/format";
import { localDay } from "@/lib/time";
import { useApp, useDataVersion } from "@/state/app";
import { cn } from "@/ui/cn";
import { haptic } from "@/ui/haptics";
import { Icon } from "@/ui/Icon";
import { push } from "@/ui/navigate";
import { CAPTION } from "@/ui/metrics/primitives";
import { Press } from "@/ui/Press";
import { SectionShell } from "@/ui/shells/SectionShell";
import { Text } from "@/ui/Text";
import { useTheme } from "@/ui/theme";
import type { LifeBandMeasureType } from "../../../modules/pulse-bt";

type SyncedFallback = {
  hr: number | null;
  systolicBp: number | null;
  diastolicBp: number | null;
  spo2: number | null;
  tempC: number | null;
  hrvMs: number | null;
  stress: number | null;
  steps: number | null;
};

const EMPTY_FALLBACK: SyncedFallback = {
  hr: null,
  systolicBp: null,
  diastolicBp: null,
  spo2: null,
  tempC: null,
  hrvMs: null,
  stress: null,
  steps: null,
};

export function LiveBandMeasureCard() {
  const source = useApp((s) => s.source);
  const store = useApp((s) => s.store);
  const profile = useApp((s) => s.profile);
  const version = useDataVersion();
  const lb = useSyncExternalStore(lifeBand.subscribe, lifeBand.getSnapshot, lifeBand.getSnapshot);
  const { c } = useTheme();
  const [fallback, setFallback] = useState<SyncedFallback>(EMPTY_FALLBACK);

  useEffect(() => {
    if (source !== "life_band" || !store) return;
    let alive = true;
    const tz = profile?.timeZone ?? "UTC";
    const today = localDay(Math.floor(Date.now() / 1000), tz);

    void (async () => {
      try {
        const [metrics, bps, bounds, scoreRow] = await Promise.all([
          store.allMetrics(),
          store.allBloodPressure(),
          store.hrBounds(),
          store.getScores(today),
        ]);
        const latestHrSample = bounds ? (await store.readHr(bounds.last - 60, bounds.last + 1)).at(-1) : null;
        const latestMetric = metrics.slice().sort((a, b) => (a.day < b.day ? 1 : -1));
        const findMetric = <T,>(pick: (m: (typeof metrics)[number]) => T | null) => {
          for (const m of latestMetric) {
            const v = pick(m);
            if (v !== null && v !== undefined) return v;
          }
          return null;
        };
        const latestBp = bps[0] ?? null;
        const todaySteps = metrics.find((m) => m.day === today)?.steps ?? findMetric((m) => m.steps);
        const stressAvg = scoreRow?.stress?.average ?? null;

        if (!alive) return;
        setFallback({
          hr: latestHrSample?.bpm ?? findMetric((m) => m.rhrBpm),
          systolicBp: latestBp?.systolicMmhg ?? null,
          diastolicBp: latestBp?.diastolicMmhg ?? null,
          spo2: findMetric((m) => m.spo2Pct),
          tempC: findMetric((m) => m.nightlyTempC),
          hrvMs: findMetric((m) => m.hrvMs),
          stress: stressAvg != null ? Math.round(stressAvg) : null,
          steps: todaySteps,
        });
      } catch {
        // Keep last fallback on read error
      }
    })();

    return () => {
      alive = false;
    };
  }, [source, store, profile?.timeZone, version]);

  if (source !== "life_band" || !lb.available) return null;

  const isMeasuring = (key: LifeBandMeasureType) =>
    lb.activeMeasurement === key ||
    (key === "bp" && lb.activeMeasurement === "blood_pressure") ||
    (key === "hr" && lb.activeMeasurement === "heart_rate") ||
    (key === "temp" && lb.activeMeasurement === "temperature");

  const toggleMeasure = (key: LifeBandMeasureType) => {
    haptic.tap();
    if (!lb.connected) {
      if (lb.remembered) void lifeBand.connect(lb.remembered.address, lb.remembered.name);
      else push("/settings?s=live");
      return;
    }
    if (isMeasuring(key)) lifeBand.stopMeasure();
    else lifeBand.measure(key);
  };

  const hrVal = lb.live.hr ?? fallback.hr;
  const sysVal = lb.live.systolicBp ?? fallback.systolicBp;
  const diaVal = lb.live.diastolicBp ?? fallback.diastolicBp;
  const spo2Val = lb.live.spo2 ?? fallback.spo2;
  const tempVal = lb.live.tempC ?? fallback.tempC;
  const hrvVal = lb.live.hrvMs ?? fallback.hrvMs;
  const stressVal = lb.live.stress ?? fallback.stress;
  const stepsVal =
    lb.live.steps != null && lb.live.steps > 0
      ? Math.max(lb.live.steps, fallback.steps ?? 0)
      : fallback.steps ?? lb.live.steps;

  const tiles: {
    key: string;
    label: string;
    value: string;
    tag: string;
    icon: typeof Heart;
    onPress: () => void;
    active: boolean;
    wide?: boolean;
  }[] = [
    {
      key: "hr",
      label: "Heart Rate",
      value: hrVal != null ? `${Math.round(hrVal)} bpm` : MISSING,
      tag: lb.live.hr != null ? "Live" : fallback.hr != null ? "Synced" : "Tap to measure",
      icon: Heart,
      onPress: () => toggleMeasure("hr"),
      active: isMeasuring("hr"),
    },
    {
      key: "bp",
      label: "Blood Pressure",
      value: sysVal != null && diaVal != null ? `${Math.round(sysVal)}/${Math.round(diaVal)}` : MISSING,
      tag: lb.live.systolicBp != null ? "Live · mmHg" : fallback.systolicBp != null ? "Synced · mmHg" : "Tap to measure",
      icon: Stethoscope,
      onPress: () => toggleMeasure("bp"),
      active: isMeasuring("bp"),
    },
    {
      key: "spo2",
      label: "SpO₂",
      value: spo2Val != null ? `${Math.round(spo2Val)}%` : MISSING,
      tag: lb.live.spo2 != null ? "Live" : fallback.spo2 != null ? "Synced" : "Tap to measure",
      icon: Droplet,
      onPress: () => toggleMeasure("spo2"),
      active: isMeasuring("spo2"),
    },
    {
      key: "temp",
      label: "Temperature",
      value: tempVal != null ? `${tempVal.toFixed(1)} °C` : MISSING,
      tag: lb.live.tempC != null ? "Live" : fallback.tempC != null ? "Synced" : "Tap to measure",
      icon: Thermometer,
      onPress: () => toggleMeasure("temp"),
      active: isMeasuring("temp"),
    },
    {
      key: "hrv",
      label: "HRV",
      value: hrvVal != null ? `${Math.round(hrvVal)} ms` : MISSING,
      tag: lb.live.hrvMs != null ? "Live" : fallback.hrvMs != null ? "Synced" : "Tap to measure",
      icon: Activity,
      onPress: () => toggleMeasure("stress"),
      active: isMeasuring("stress"),
    },
    {
      key: "stress",
      label: "Stress",
      value: stressVal != null ? String(Math.round(stressVal)) : MISSING,
      tag: lb.live.stress != null ? "Live" : fallback.stress != null ? "Synced" : "Tap to measure",
      icon: Gauge,
      onPress: () => toggleMeasure("stress"),
      active: isMeasuring("stress"),
    },
    {
      key: "steps",
      label: "Steps",
      value: stepsVal != null ? Math.round(stepsVal).toLocaleString() : MISSING,
      tag: lb.live.steps != null ? "Live · tap to refresh" : fallback.steps != null ? "Synced · tap to refresh" : "Tap to refresh",
      icon: Footprints,
      onPress: () => {
        haptic.tap();
        if (!lb.connected) {
          if (lb.remembered) void lifeBand.connect(lb.remembered.address, lb.remembered.name);
          else push("/settings?s=live");
        } else {
          lifeBand.pollSteps();
        }
      },
      active: false,
      wide: true,
    },
  ];

  const action = lb.connected ? (
    <Press
      onPress={() => {
        haptic.tap();
        if (lb.activeMeasurement) lifeBand.stopMeasure();
        else lifeBand.measureAll();
      }}
      className="rounded-lg bg-foreground/[0.06] px-2.5 py-1"
    >
      <Text className="text-[12px] font-bold uppercase tracking-[0.06em]">
        {lb.activeMeasurement ? "Stop" : "Measure All"}
      </Text>
    </Press>
  ) : (
    <Press
      onPress={() => {
        if (lb.remembered) void lifeBand.connect(lb.remembered.address, lb.remembered.name);
        else push("/settings?s=live");
      }}
      className="rounded-lg bg-foreground/[0.06] px-2.5 py-1"
    >
      <Text className="text-[12px] font-bold uppercase tracking-[0.06em]">
        {lb.connecting ? "Connecting…" : "Connect"}
      </Text>
    </Press>
  );

  return (
    <SectionShell variant="card" title="Live Band Readings" info={false} action={action}>
      <Text className={cn(CAPTION, "mb-3")}>
        {lb.measurementStatus ??
          (lb.connected
            ? `Connected${lb.batteryPct !== null ? ` · ${lb.batteryPct}%` : ""} · Tap any card to take a live reading.`
            : "Showing last synced readings · Connect band for live measurement.")}
      </Text>
      <View className="flex-row flex-wrap gap-2.5">
        {tiles.map((item) => (
          <Press
            key={item.key}
            onPress={item.onPress}
            className={cn(
              item.wide ? "w-full" : "w-[48%]",
              "rounded-xl border p-3",
              item.active ? "border-primary bg-primary/10" : "border-border bg-foreground/[0.03]",
            )}
          >
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <Icon icon={item.icon} size={14} tone={item.active ? "recovery-red-text" : "muted-foreground"} strokeWidth={2} />
                <Text className="text-[12px] font-medium text-muted-foreground">{item.label}</Text>
              </View>
              {item.active && <ActivityIndicator size="small" color={c["recovery-red"]} />}
            </View>
            <Text className="mt-1.5 font-numeric text-[20px] font-bold tabular-nums">{item.value}</Text>
            <Text className="mt-0.5 text-[11px] text-muted-foreground">{item.active ? "Measuring…" : item.tag}</Text>
          </Press>
        ))}
      </View>
    </SectionShell>
  );
}
