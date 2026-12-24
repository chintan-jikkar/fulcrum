// Overview's short view of this month's budgets: the three most used, and a way to the rest.
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { isOver } from "@/components/BudgetRow";
import { Group, SectionTitle } from "@/components/ui";
import type { Budget } from "@/lib/api";
import { useColors } from "@/lib/theme";

export function BudgetSummary({ budgets }: { budgets: Budget[] }) {
  const c = useColors();
  const over = budgets.filter(isOver).length;
  // Over-budget ones first, then by the share used. These are the server's integers, for order only.
  const top = [...budgets].sort((a, b) => Number(isOver(b)) - Number(isOver(a)) || (b.used_bps ?? 0) - (a.used_bps ?? 0)).slice(0, 3);
  const title = budgets.length === 0 ? "Set a monthly budget" : `${budgets.length} ${budgets.length === 1 ? "budget" : "budgets"} · ${over ? `${over} over` : "none over"}`;
  return (
    <View>
      <SectionTitle>Budgets this month</SectionTitle>
      <Group>
        <Pressable accessibilityRole="button" onPress={() => router.push("/budgets")} style={({ pressed }) => [styles.body, { opacity: pressed ? 0.7 : 1 }]}>
          {top.map((b) => (
            <View key={b.id} style={styles.line}>
              <Text style={{ color: c.text, fontSize: 15 }}>{b.category_name}</Text>
              <Text style={{ color: isOver(b) ? c.out : c.muted, fontSize: 15, fontWeight: isOver(b) ? "700" : "400", fontVariant: ["tabular-nums"], marginLeft: "auto" }}>
                {`${isOver(b) ? "Over budget · left" : "Left"} ${b.left.display}`}
              </Text>
            </View>
          ))}
          <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>{title}</Text>
        </Pressable>
      </Group>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
  line: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 8 },
});
