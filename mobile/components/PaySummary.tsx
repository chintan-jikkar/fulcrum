// Overview's view of pay: paydays waiting to be confirmed, and the way to jobs and shifts.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { PaydayCard } from "@/components/PaydayCard";
import { Group, SectionTitle } from "@/components/ui";
import type { Period } from "@/lib/api";
import { useColors } from "@/lib/theme";

export function PaySummary({ periods, jobs, today }: { periods: Period[]; jobs: number; today: string }) {
  const c = useColors();
  return (
    <View>
      <SectionTitle>Pay</SectionTitle>
      {periods
        .filter((p) => p.status === "due")
        .map((p) => (
          <PaydayCard key={`${p.profile_id} ${p.period_start}`} period={p} today={today} />
        ))}
      <Group>
        <Pressable accessibilityRole="button" onPress={() => router.push("/pay")} style={({ pressed }) => [styles.link, { opacity: pressed ? 0.7 : 1 }]}>
          <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>{jobs ? "Shifts and paydays" : "Add a job to track shifts and pay"}</Text>
        </Pressable>
      </Group>
    </View>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 12 },
});
