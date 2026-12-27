// One budget's figures. Every number is the server's text; only the bar's width is worked out
// here, from the server's basis points. Over budget is said in words and an icon, not just red.
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { Budget } from "@/lib/api";
import { useColors } from "@/lib/theme";
import { budgetLeft } from "@/lib/words";

export const isOver = (b: Budget) => b.left.minor < 0;

export function BudgetRow({ budget: b, first, onPress }: { budget: Budget; first: boolean; onPress: () => void }) {
  const c = useColors();
  const over = isOver(b);
  const used = b.used_display ? `${b.used_display} used` : "nothing available to spend";
  const carried = b.carry.minor !== 0 ? `Carried over ${b.carry.display}` : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[b.category_name, over ? "over budget" : null, `budgeted ${b.amount.display}`, carried, `spent ${b.spent.display}`, `left ${b.left.display}`, used].filter(Boolean).join(", ")}
      accessibilityHint="Edit this budget"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.line : c.card }, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
    >
      <View style={styles.line}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{b.category_name}</Text>
        {over && (
          <View style={styles.over}>
            <SymbolView name="exclamationmark.triangle.fill" size={13} tintColor={c.out} />
            <Text style={{ color: c.out, fontSize: 13, fontWeight: "700" }}>Over budget</Text>
          </View>
        )}
      </View>
      <View style={[styles.bar, { backgroundColor: c.line }]}>
        <View style={{ width: `${over ? 100 : Math.min(Math.max(b.used_bps ?? 0, 0) / 100, 100)}%`, height: "100%", backgroundColor: over ? c.out : c.a }} />
      </View>
      <View style={styles.line}>
        <Text style={[styles.figure, { color: c.muted }]}>{`Budgeted ${b.amount.display}`}</Text>
        <Text style={[styles.figure, { color: c.muted }]}>{`Spent ${b.spent.display}`}</Text>
        <Text style={[styles.figure, { color: over ? c.out : c.text, fontWeight: "700" }]}>{budgetLeft(b.left)}</Text>
      </View>
      <Text style={[styles.figure, { color: c.muted }]}>{[used, carried, b.rollover ? "rolls over" : null].filter(Boolean).join(" · ")}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14, paddingVertical: 12, gap: 6 },
  line: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 10, rowGap: 2 },
  over: { flexDirection: "row", alignItems: "center", gap: 4 },
  bar: { height: 8, borderRadius: 4, overflow: "hidden" },
  figure: { fontSize: 14, fontVariant: ["tabular-nums"] },
});
