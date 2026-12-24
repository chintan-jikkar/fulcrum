// A payday waiting to be confirmed. The figure is an estimate and is labelled as one.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text } from "react-native";

import type { Period } from "@/lib/api";
import { confirmPayday, periodDates, periodStatus } from "@/lib/pay";
import { useColors } from "@/lib/theme";

export function PaydayCard({ period: p, today }: { period: Period; today: string }) {
  const c = useColors();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(confirmPayday(p))} style={({ pressed }) => [styles.card, { backgroundColor: c.card, borderColor: c.warn, opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: c.text, fontSize: 16, fontWeight: "700" }}>{`${p.profile_name} payday`}</Text>
      <Text style={{ color: c.muted, fontSize: 13 }}>{`${periodDates(p, today)} · ${p.hours} hours`}</Text>
      <Text style={{ color: c.warn, fontSize: 13, fontWeight: "600" }}>{periodStatus(p, today)}</Text>
      <Text style={{ color: c.text, fontSize: 16, fontVariant: ["tabular-nums"] }}>{`Estimated ${p.net.display}`}</Text>
      <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>Has it arrived? Tap to confirm</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 4, marginBottom: 8 },
});
