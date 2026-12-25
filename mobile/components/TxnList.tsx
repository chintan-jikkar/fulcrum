// The transaction list, grouped by day. Used by Activity and by a person's page on Friends.
// Tapping a row opens its detail sheet (app/txn/[id].tsx).
import { router } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { type ComponentProps, type ReactElement, useMemo } from "react";
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";

import { CategoryMark, Mark } from "@/components/ui";
import type { Txn } from "@/lib/api";
import { refreshBook } from "@/lib/book";
import { useColors } from "@/lib/theme";
import { dayLabel, METHOD_LABEL, route, rowAmount, templateIcon, templateLabel } from "@/lib/txn";

function Row({ txn }: { txn: Txn }) {
  const c = useColors();
  const voided = txn.voided_at !== null;
  const { text, tone } = rowAmount(txn);
  const label = templateLabel(txn.template);
  const sub = [txn.memo ? label : null, route(txn), txn.category?.name, txn.method ? METHOD_LABEL[txn.method] : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/txn/[id]", params: { id: txn.id } })}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.line : c.card }]}
    >
      {txn.brand ? (
        <Mark brand={txn.brand} fallback="?" size={38} />
      ) : txn.category?.icon || txn.category?.color ? (
        <CategoryMark icon={txn.category.icon} color={txn.category.color} size={38} />
      ) : (
        <View style={[styles.icon, { backgroundColor: c.bg }]}>
          <SymbolView name={templateIcon(txn.template) as SymbolViewProps["name"]} size={17} tintColor={c.a} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 150, gap: 2 }}>
        <Text
          numberOfLines={2}
          style={[styles.title, { color: voided ? c.muted : c.text, textDecorationLine: voided ? "line-through" : "none" }]}
        >
          {txn.memo || label}
        </Text>
        <Text numberOfLines={1} style={[styles.sub, { color: c.muted }]}>
          {voided ? `Voided · ${sub}` : sub}
        </Text>
      </View>
      <Text
        style={[
          styles.amount,
          {
            color: voided ? c.muted : tone === "in" ? c.in : tone === "out" ? c.text : c.muted,
            textDecorationLine: voided ? "line-through" : "none",
          },
        ]}
      >
        {text}
      </Text>
    </Pressable>
  );
}

export default function TxnList({
  txns,
  today,
  header,
  empty,
  onScroll,
}: {
  txns: Txn[];
  today: string;
  header?: ReactElement;
  empty?: string;
  onScroll?: ComponentProps<typeof SectionList>["onScroll"];
}) {
  const c = useColors();
  const sections = useMemo(() => {
    const byDay = new Map<string, Txn[]>();
    for (const t of txns) byDay.set(t.occurred_on, [...(byDay.get(t.occurred_on) ?? []), t]);
    return [...byDay.entries()].map(([day, data]) => ({ title: dayLabel(day, today), data }));
  }, [txns, today]);

  return (
    <SectionList
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: 100 }}
      onScroll={onScroll}
      scrollEventThrottle={16}
      sections={sections}
      keyExtractor={(t) => t.id}
      ListHeaderComponent={header}
      ListEmptyComponent={<Text style={[styles.empty, { color: c.muted }]}>{empty ?? "Nothing here yet."}</Text>}
      renderSectionHeader={({ section }) => (
        <Text style={[styles.day, { color: c.muted, backgroundColor: c.bg }]}>{section.title.toUpperCase()}</Text>
      )}
      renderItem={({ item, index, section }) => (
        <View
          style={[
            styles.cell,
            index === 0 && styles.first,
            index === section.data.length - 1 && styles.last,
          ]}
        >
          <Row txn={item} />
          {index < section.data.length - 1 && <View style={[styles.sep, { backgroundColor: c.line }]} />}
        </View>
      )}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={false} onRefresh={refreshBook} />}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled" // a result or chip answers the first tap
    />
  );
}

const styles = StyleSheet.create({
  day: { fontSize: 13, fontWeight: "600", paddingTop: 18, paddingBottom: 6, paddingHorizontal: 32 },
  cell: { marginHorizontal: 16, overflow: "hidden" },
  first: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  last: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingVertical: 11, paddingHorizontal: 14 },
  icon: { width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 16, fontWeight: "600" },
  sub: { fontSize: 13 },
  amount: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"], marginLeft: "auto" }, // wraps under the title at large text
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 64 },
  empty: { textAlign: "center", marginTop: 40, fontSize: 15 },
});
