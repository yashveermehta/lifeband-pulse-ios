// Nap `/sleep/nap/[id]` (spec §7.4), ported from pulse src/app/(app)/sleep/nap/[id]/page.tsx: the nap on its own, as `/sleep`
// shows the main sleep. Back falls back to that day's Sleep.
import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Trash2 } from "lucide-react-native";
import { deleteManualNap, isManualNap } from "@/actions/nap";
import { actionCtx, dataChanged, rescore } from "@/state/app";
import { Button } from "@/ui/Button";
import { haptic } from "@/ui/haptics";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";
import { toast } from "@/ui/Toast";
import { useCoachSetup } from "@/coach/session";
import { coachReady } from "@/coach/providers";
import { ActivityCoach } from "../coach/ActivityCoach";
import { useTranslation } from "react-i18next";
import { clock, dayLabel } from "@/lib/format";
import { dayHref } from "@/lib/url";
import { todayOf } from "@/queries/common";
import { getNap } from "@/queries/mobileExtras";
import { SleepStages } from "@/ui/metrics/SleepStages";
import { DetailShell } from "@/ui/shells/DetailShell";
import { EmptyState } from "@/ui/shells/EmptyState";
import { SectionShell } from "@/ui/shells/SectionShell";
import { useScreen } from "../useScreen";
import { NapSkeleton } from "./NapSkeleton";

export function NapScreen({ id }: { id: string }) {
  const { t } = useTranslation("sleep");
  const { t: coachT } = useTranslation("coach");
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const setup = useCoachSetup();
  const coach = coachReady(setup);
  const { data } = useScreen(async (ctx) => ({ vm: await getNap(id, ctx), today: todayOf(ctx), timeZone: ctx.timeZone }), ["nap", id]);
  if (!data) return <NapSkeleton />;
  const { vm, today, timeZone } = data;
  // The web calls notFound(): its default page says this.
  if (!vm) return <DetailShell title={t("nap.title")} align="start" primary={<EmptyState body={t("nap.notFound")} />} />;
  return (
    <View className="flex-1">
      <DetailShell
        floatingAction={!coach}
        title={t("nap.title")}
        subtitle={t("nap.when", { day: dayLabel(vm.day, today), start: clock(vm.start, timeZone), end: clock(vm.end, timeZone) })}
        align="start"
        backHref={dayHref("/sleep", vm.day, today)}
        primary={
          <View className="gap-3">
            <SectionShell variant="card" title={t("nap.title")}>
              <SleepStages hours={vm.hours} hr={vm.hr} data={vm.stages} />
            </SectionShell>
            {isManualNap(vm.id) && (
              <Button
                variant="secondary"
                disabled={deleting}
                onPress={async () => {
                  haptic.warning();
                  setDeleting(true);
                  const r = await deleteManualNap(actionCtx(), vm.id);
                  setDeleting(false);
                  if (!r.ok) {
                    toast.error(r.error);
                    return;
                  }
                  dataChanged();
                  void rescore();
                  toast.success(t("nap.deleted"));
                  router.replace(dayHref("/sleep", vm.day, today));
                }}
              >
                <Icon icon={Trash2} size={18} tone="destructive" />
                <Text className="text-[13px] font-bold uppercase tracking-[0.1em] text-destructive">{t("nap.delete")}</Text>
              </Button>
            )}
          </View>
        }
      />
      {coach && <ActivityCoach activity={{ kind: "nap", id: vm.id }} question={coachT("activity.napQuestion", { day: vm.day, time: clock(vm.start, timeZone) })} setup={setup} />}
    </View>
  );
}
