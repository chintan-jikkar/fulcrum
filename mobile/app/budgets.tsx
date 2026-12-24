// Monthly budgets per spending category (CLAUDE.md §12): this month or an earlier one.
// The server works out spent, left and percent used; a future month has no figures, so the
// switcher stops at this month.
import { router, Stack } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { BudgetRow } from "@/components/BudgetRow";
import { Note } from "@/components/Form";
import { ErrorText, Group, Loading } from "@/components/ui";
import { type Budget, get } from "@/lib/api";
import { useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";

/** "2026-12" moved by `by` months. Calendar arithmetic only. */
const moveMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
};

export default function BudgetsScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [picked, setPicked] = useState<string | null>(null); // null: this month
  const [past, setPast] = useState<{ month: string; list: Budget[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  // An earlier month is fetched here; this month comes with everything else in the book.
  useEffect(() => {
    if (!picked) return;
    let stale = false; // a quick second tap must not be overwritten by the first answer
    setError(null);
    get<Budget[]>(`/budgets?month=${picked}`)
      .then((list) => !stale && setPast({ month: picked, list }))
      .catch((e) => !stale && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      stale = true;
    };
  }, [picked, book, tries]);

  if (!book) return <Loading error={loadError} />;
  const thisMonth = book.summary.as_of.slice(0, 7);
  const month = picked ?? thisMonth;
  const list = !picked ? book.budgets : past?.month === picked ? past.list : null;
  const go = (by: number) => {
    const next = moveMonth(month, by);
    setError(null);
    setPicked(next >= thisMonth ? null : next);
  };

  const arrow = (label: string, text: string, by: number, off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: off }} disabled={off} onPress={() => go(by)} style={[styles.arrow, { backgroundColor: c.card, opacity: off ? 0.35 : 1 }]}>
      <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 22 }}>{text}</Text>
    </Pressable>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: "Budgets",
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="Add budget" onPress={() => router.push("/budget-edit")} hitSlop={12}>
              <Text maxFontSizeMultiplier={1.3} style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Add</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
        <View style={styles.switcher}>
          {arrow("Previous month", "‹", -1, false)}
          <Text accessibilityRole="header" adjustsFontSizeToFit numberOfLines={1} style={[styles.month, { color: c.text }]}>{monthName(month)}</Text>
          {arrow("Next month", "›", 1, !picked)}
        </View>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Pressable accessibilityRole="button" onPress={() => setTries(tries + 1)} style={styles.retry}>
              <Text style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Try again</Text>
            </Pressable>
          </>
        ) : list === null ? (
          <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 30 }} />
        ) : list.length === 0 ? (
          <Text style={{ color: c.muted, textAlign: "center", marginTop: 24, lineHeight: 21 }}>
            {picked ? "No budgets had started in this month." : "No budgets yet. Tap Add to set a monthly amount for a category."}
          </Text>
        ) : (
          <Group>
            {list.map((b, i) => (
              <BudgetRow key={b.id} budget={b} first={i === 0} onPress={() => router.push({ pathname: "/budget-edit", params: { id: b.id } })} />
            ))}
          </Group>
        )}
        <Note>Spending includes subcategories, and refunds take away from it. A budget starts in the month you add it.</Note>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  switcher: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 },
  arrow: { minWidth: 48, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  month: { flex: 1, textAlign: "center", fontSize: 18, fontWeight: "700" },
  retry: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
