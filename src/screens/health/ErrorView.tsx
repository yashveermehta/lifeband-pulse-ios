// The web's (app)/error.tsx: the shell stays, the screen offers a retry. Pulse's copy.
import { View } from "react-native";
import { i18n } from "@/i18n/config";
import { useTranslation } from "react-i18next";
import { CircleAlert } from "lucide-react-native";
import { DetailShell } from "@/ui/shells/DetailShell";
import { EmptyState } from "@/ui/shells/EmptyState";
import { PageShell } from "@/ui/shells/PageShell";

import { Text } from "@/ui/Text";

function Body({ retry, error }: { retry: () => void; error?: Error }) {
  const { t } = useTranslation("health");
  return (
    <View accessibilityRole="alert" className="pt-16">
      <EmptyState icon={CircleAlert} body={t("error.load")} action={{ label: t("actions.tryAgain", { ns: "common" }), onClick: retry }} />
      {!!error?.message && <Text selectable className="mt-3 px-6 text-center text-[11px] text-foreground-muted">{error.message}</Text>}
    </View>
  );
}

/** `detail`: a pushed screen keeps its Back button. `title`: the screen's own; without it a pushed screen shows none and
 *  the Health tab its tab name. */
export function ErrorView({ retry, detail, title, error }: { retry: () => void; detail?: boolean; title?: string; error?: Error }) {
  return detail ? <DetailShell title={title ?? ""} primary={<Body retry={retry} error={error} />} /> : <PageShell title={title ?? i18n.t("ui:tabs.health")}><Body retry={retry} error={error} /></PageShell>;
}
