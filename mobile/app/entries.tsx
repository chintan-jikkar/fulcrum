// The entries behind one category's total for a period, by day (opened from app/month.tsx).
import { Stack, useLocalSearchParams } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import TxnList from "@/components/TxnList";
import { Loading } from "@/components/ui";
import { useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";
import { dateText } from "@/lib/words";

export default function EntriesScreen() {
  const c = useColors();
  const { category, start, end, title, total } = useLocalSearchParams<Record<"category" | "start" | "end" | "title" | "total", string>>();
  const { book, error } = useBook();
  if (!book) return <Loading error={error} />;
  // The category and its subcategories, as its total counts them. Crossed-out entries don't count.
  const ids = new Set([category, ...book.categories.filter((k) => k.parent_id === category).map((k) => k.id)]);
  const txns = book.transactions.filter((t) => !t.voided_at && t.category && ids.has(t.category.id) && t.occurred_on >= start && t.occurred_on <= end);
  return (
    <>
      <Stack.Screen options={{ title }} />
      <TxnList
        txns={txns}
        today={book.summary.as_of}
        empty="No entries."
        header={
          <View style={styles.header}>
            <Text style={{ color: c.text, fontSize: 32, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{total}</Text>
            <Text style={{ color: c.muted, fontSize: 14 }}>{`${dateText(start)} to ${dateText(end)}`}</Text>
          </View>
        }
      />
    </>
  );
}

const styles = StyleSheet.create({ header: { padding: 16, paddingBottom: 0, alignItems: "center", gap: 4 } });
