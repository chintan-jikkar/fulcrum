// Recurring payments: subscriptions, transit passes, rent and other repeating charges (D-079). Nothing posts by itself: on the due date
// you confirm it was charged (Paid, which writes the spend), Skip this time, or Stop tracking it.
import { router, Stack } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Group, Mark, SectionTitle, Loading } from "@/components/ui";
import type { Rule } from "@/lib/api";
import { useBook } from "@/lib/book";
import { groupRules } from "@/lib/groupRules";
import { CADENCE, ruleMenu } from "@/lib/rules";
import { useColors } from "@/lib/theme";
import { dueText } from "@/lib/txn";

export default function SubscriptionsScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  if (!book) return <Loading error={loadError} />;
  const active = book.rules.filter((r) => r.is_active);
  const stopped = book.rules.filter((r) => !r.is_active);

  const row = (r: Rule, first: boolean) => (
    <Pressable
      accessibilityRole="button"
      key={r.id}
      onPress={() => ruleMenu(r, book)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : c.card },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      <Mark brand={r.brand} fallback={r.name[0] ?? "?"} size={36} />
      <View style={{ flex: 1, minWidth: 150, gap: 2 }}>
        <Text style={{ color: r.is_active ? c.text : c.muted, fontSize: 16, fontWeight: "600" }}>{r.name}</Text>
        <Text style={{ color: r.is_active && r.remind ? c.warn : c.muted, fontSize: 13, fontWeight: r.remind ? "600" : "400" }} numberOfLines={1}>
          {r.is_active ? `${dueText(r.days_until_due)} · ${r.funding_name}` : "stopped"}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", marginLeft: "auto" }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{r.amount.display}</Text>
        <Text style={{ color: c.muted, fontSize: 12 }}>{CADENCE[r.cadence]}</Text>
      </View>
    </Pressable>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: "Recurring payments",
          headerRight: () => (
            <Pressable accessibilityRole="button" onPress={() => router.push("/subscription-new")} hitSlop={12}>
              <Text maxFontSizeMultiplier={1.3} style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Add</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
        {active.length === 0 && (
          <Text style={{ color: c.muted, textAlign: "center", marginTop: 20, lineHeight: 21 }}>
            Nothing tracked yet. Tap Add for Netflix, a monthly transit pass, rent…
          </Text>
        )}
        {groupRules(active).map(([category, list]) => (
          <View key={category}>
            <SectionTitle>{category}</SectionTitle>
            <Group>{list.map((r, i) => row(r, i === 0))}</Group>
          </View>
        ))}
        {stopped.length > 0 && (
          <>
            <SectionTitle>Stopped</SectionTitle>
            <Group>{stopped.map((r, i) => row(r, i === 0))}</Group>
          </>
        )}
        <Text style={[styles.note, { color: c.muted }]}>
          Nothing is recorded by itself. When one is due, tap it and choose Paid to record the charge, or Skip.
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  note: { fontSize: 13, marginTop: 16, marginHorizontal: 4, lineHeight: 18 },
});
