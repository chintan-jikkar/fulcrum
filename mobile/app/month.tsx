// Money in and out by category, for this month or another period, opened from Overview. A category
// opens its entries (app/entries.tsx). Every figure is the server's text.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { TrendChart } from "@/components/TrendChart";
import { CategoryMark, Chip, ChipWrap, ErrorText, Group, Loading, SectionTitle } from "@/components/ui";
import { get, type Summary } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { periods } from "@/lib/periods";
import { useColors } from "@/lib/theme";
import { underParents } from "@/lib/words";

type Totals = Summary["month"];

export default function MonthScreen() {
  const c = useColors();
  const { book, error } = useBook();
  const [refreshing, setRefreshing] = useState(false);
  const [key, setKey] = useState("now");
  const [other, setOther] = useState<{ key: string; totals: Totals } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const all = book ? periods(book.summary.as_of) : [];
  const period = all.find((p) => p.key === key);
  const { start, end } = period ?? {};

  // This month comes with the book; any other period is asked for, again whenever the book changes.
  useEffect(() => {
    setFailed(null);
    if (key === "now" || !start) return;
    let stale = false; // a slow answer for a period no longer picked must not be shown
    get<Totals>(`/totals?start=${start}&end=${end}`)
      .then((totals) => !stale && setOther({ key, totals }))
      .catch((e) => !stale && setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      stale = true;
    };
  }, [key, start, end, book]);

  const refresh = async () => {
    setRefreshing(true);
    await refreshBook();
    setRefreshing(false);
  };

  if (!book || !period) return <Loading error={error} />;

  const totals = key === "now" ? book.summary.month : other?.key === key ? other.totals : null;
  const parentName = (id?: string | null) => book.categories.find((k) => k.id === id)?.name;

  const section = (title: string, kind: "expense" | "income", total: string, none: string) => {
    const list = totals?.categories.filter((k) => k.kind === kind) ?? [];
    return (
      <View>
        <SectionTitle>{`${title} · ${total}`}</SectionTitle>
        {list.length === 0 ? (
          <Text style={{ color: c.muted, fontSize: 15, marginLeft: 16 }}>{none}</Text>
        ) : (
          <Group style={{ paddingVertical: 6 }}>
            {/* A parent's total already counts its subcategories, so they go under it as "of which". */}
            {underParents(list).map(({ item: k, under }) => (
              <Pressable
                key={k.id}
                accessibilityRole="button"
                accessibilityHint="Shows the entries"
                onPress={() => router.push({ pathname: "/entries", params: { category: k.id, start, end, title: k.name, total: k.total.display } })}
                style={({ pressed }) => [styles.spendRow, under && { paddingLeft: 42 }, { opacity: pressed ? 0.6 : 1 }]}
              >
                <View style={styles.spendTop}>
                  <CategoryMark icon={k.icon} color={k.color} size={20} />
                  <Text style={{ color: c.text, fontSize: 15, flexShrink: 1 }}>{under ? `of which ${k.name}` : k.parent_id ? `${parentName(k.parent_id)} › ${k.name}` : k.name}</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontVariant: ["tabular-nums"], marginLeft: "auto" }}>{k.total.display}</Text>
                </View>
                <View style={[styles.bar, { backgroundColor: c.line }]}>
                  {/* share_bps comes from the server: a width, not money math */}
                  <View style={{ width: `${k.share_bps / 100}%`, height: "100%", borderRadius: 3, backgroundColor: k.color ?? c.a }} />
                </View>
              </Pressable>
            ))}
          </Group>
        )}
      </View>
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error && <ErrorText style={{ marginTop: 0 }}>{`${error} Showing what was last loaded. Pull down to try again.`}</ErrorText>}

      <ChipWrap>
        {all.map((p) => (
          <Chip key={p.key} label={p.label} on={p.key === key} onPress={() => setKey(p.key)} />
        ))}
      </ChipWrap>

      {failed && <ErrorText style={{ marginTop: 0 }}>{failed}</ErrorText>}
      {!totals && !failed && <Loading error={null} />}
      {totals && section("Money out", "expense", totals.expense.display, "Nothing spent.")}
      {totals && section("Money in", "income", totals.income.display, "Nothing came in.")}

      <TrendChart points={book.trend} />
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
