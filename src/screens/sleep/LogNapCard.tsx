// Log a nap card on `/sleep`: lets the owner record a daytime or evening nap when a band misses it.
// Uses simple 15-minute steppers (no extra native picker needed) and writes a manual `isMain: false` Session.
import { useState } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { Moon } from "lucide-react-native";
import { logNap } from "@/actions/nap";
import { actionCtx, dataChanged, rescore } from "@/state/app";
import { Button } from "@/ui/Button";
import { haptic } from "@/ui/haptics";
import { Icon } from "@/ui/Icon";
import { CAPTION, LABEL } from "@/ui/metrics/primitives";
import { Press } from "@/ui/Press";
import { SectionShell } from "@/ui/shells/SectionShell";
import { Text } from "@/ui/Text";
import { toast } from "@/ui/Toast";

const STEP_MIN = 15;
const DAY_MIN = 1440;

const fmtMin = (m: number) => {
  const w = ((m % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return `${String(Math.floor(w / 60)).padStart(2, "0")}:${String(w % 60).padStart(2, "0")}`;
};

const defaultEndMin = () => {
  const now = new Date();
  const total = now.getHours() * 60 + now.getMinutes();
  return Math.max(45, Math.floor(total / STEP_MIN) * STEP_MIN);
};

export function LogNapCard({ day }: { day: string }) {
  const { t } = useTranslation("sleep");
  const [endMin, setEndMin] = useState<number>(() => defaultEndMin());
  const [startMin, setStartMin] = useState<number>(() => (defaultEndMin() - 45 + DAY_MIN) % DAY_MIN);
  const [saving, setSaving] = useState(false);

  const durationMin = ((endMin - startMin) + DAY_MIN) % DAY_MIN || DAY_MIN;
  const step = (which: "start" | "end", delta: number) => {
    haptic.select();
    if (which === "start") setStartMin((m) => (m + delta + DAY_MIN) % DAY_MIN);
    else setEndMin((m) => (m + delta + DAY_MIN) % DAY_MIN);
  };

  const stepper = (label: string, which: "start" | "end", value: number) => (
    <View className="flex-row items-center justify-between py-1.5">
      <Text className={LABEL}>{label}</Text>
      <View className="flex-row items-center gap-2">
        <Press
          onPress={() => step(which, -STEP_MIN)}
          className="rounded-lg border border-border bg-secondary px-2.5 py-1"
          accessibilityLabel={`${label} -15m`}
        >
          <Text className="font-numeric text-xs font-bold">{`-${STEP_MIN}m`}</Text>
        </Press>
        <Text className="min-w-[56px] text-center font-numeric text-base font-bold tabular-nums">{fmtMin(value)}</Text>
        <Press
          onPress={() => step(which, STEP_MIN)}
          className="rounded-lg border border-border bg-secondary px-2.5 py-1"
          accessibilityLabel={`${label} +15m`}
        >
          <Text className="font-numeric text-xs font-bold">{`+${STEP_MIN}m`}</Text>
        </Press>
      </View>
    </View>
  );

  return (
    <SectionShell
      variant="card"
      title={t("nap.logTitle")}
      info={false}
      aside={<Text className={`${CAPTION} tabular-nums`}>{t("nap.duration", { min: durationMin })}</Text>}
    >
      <Text className={CAPTION}>{t("nap.logBody")}</Text>
      <View className="mt-3 gap-1">
        {stepper(t("nap.start"), "start", startMin)}
        {stepper(t("nap.end"), "end", endMin)}
      </View>
      <View className="mt-3">
        <Button
          variant="secondary"
          disabled={saving}
          onPress={async () => {
            haptic.tap();
            setSaving(true);
            const r = await logNap(actionCtx(), { day, startTime: fmtMin(startMin), endTime: fmtMin(endMin) });
            setSaving(false);
            if (!r.ok) {
              haptic.error();
              toast.error(r.error);
              return;
            }
            haptic.success();
            dataChanged();
            void rescore();
            toast.success(t("nap.saved", { min: r.data.asleepMin }));
          }}
        >
          <Icon icon={Moon} size={18} tone="secondary-foreground" />
          <Text className="text-[13px] font-bold uppercase tracking-[0.1em] text-secondary-foreground">
            {saving ? t("nap.saving") : t("nap.save")}
          </Text>
        </Button>
      </View>
    </SectionShell>
  );
}
