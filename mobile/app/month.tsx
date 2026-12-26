// This month in full, opened from Overview: the net worth trend, then spending by category.
// Every figure is the server's text.
import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { TrendChart } from "@/components/TrendChart";
import { CategoryMark, ErrorText, Group, Loading, SectionTitle } from "@/components/ui";
import { refreshBook, useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";
import { underParents } from "@/lib/words";

export default function MonthScreen() {
  const c = useColors();
  const { book, error } = useBook();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await refreshBook();
    setRefreshing(false);
  };

  if (!book) return <Loading error={error} />;

  // A parent's total already counts its subcategories, so they go under it as "of which".
  const parentName = (id?: string | null) => book.categories.find((k) => k.id === id)?.name;
  const spending = book.summary.month.categories.filter((k) => k.kind === "expense");

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error && <ErrorText style={{ marginTop: 0 }}>{`${error} Showing what was last loaded. Pull down to try again.`}</ErrorText>}

      <TrendChart points={book.trend} />

      <View>
        <SectionTitle>Spending</SectionTitle>
        {spending.length === 0 ? (
          <Text style={{ color: c.muted, fontSize: 15, marginLeft: 16 }}>Nothing spent yet this month.</Text>
        ) : (
          <Group style={{ paddingVertical: 6 }}>
            {underParents(spending).map(({ item: k, under }) => (
              <View key={k.id} style={[styles.spendRow, under && { paddingLeft: 42 }]}>
                <View style={styles.spendTop}>
                  <CategoryMark icon={k.icon} color={k.color} size={20} />
                  <Text style={{ color: c.text, fontSize: 15, flexShrink: 1 }}>{under ? `of which ${k.name}` : k.parent_id ? `${parentName(k.parent_id)} › ${k.name}` : k.name}</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontVariant: ["tabular-nums"], marginLeft: "auto" }}>{k.total.display}</Text>
                </View>
                <View style={[styles.bar, { backgroundColor: c.line }]}>
                  {/* share_bps comes from the server: a width, not money math */}
                  <View style={{ width: `${k.share_bps / 100}%`, height: "100%", borderRadius: 3, backgroundColor: k.color ?? c.a }} />
                </View>
              </View>
            ))}
          </Group>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 32, gap: 16 },
  spendRow: { paddingHorizontal: 14, paddingVertical: 8, gap: 6 },
  // Wraps, so that at large text sizes an amount drops to its own line instead of being cut off.
  spendTop: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", columnGap: 8 },
  bar: { height: 6, borderRadius: 3, overflow: "hidden" },
});
