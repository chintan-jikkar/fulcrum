// Activity: every transaction, newest first, grouped by day. Search by memo, shop or category,
// and narrow to one shop or category with the chips. A category chip includes its subcategories.
import { useMemo, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import TxnList from "@/components/TxnList";
import { Chip, ChipWrap, Mark, Loading, CategoryMark } from "@/components/ui";
import type { Txn } from "@/lib/api";
import { MOST_ENTRIES, useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";

type Filter = { kind: "brand"; key: string } | { kind: "category"; id: string } | null;

const FOLDED = 6; // chips shown before "+N more"

export default function ActivityScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(null);
  const [open, setOpen] = useState(false);

  // Chips: this month's biggest shops and categories first (the server's order), then the rest.
  const chips = useMemo(() => {
    if (!book) return [];
    const month = book.summary.month;
    const brands = new Map(month.merchants.map((m) => [m.key, { key: m.key, name: m.name, color: m.color, mark: m.mark }]));
    for (const t of book.transactions) if (t.brand && !brands.has(t.brand.key)) brands.set(t.brand.key, t.brand);
    const used = new Set(book.transactions.map((t) => t.category?.id)); // income ones only once used
    const cats = book.categories.filter((k) => !k.parent_id && !k.is_archived && (k.kind === "expense" || used.has(k.id)));
    const spent = month.categories.filter((k) => k.kind === "expense" && !k.parent_id).map((k) => k.id);
    const catOrder = [...spent, ...cats.map((k) => k.id).filter((id) => !spent.includes(id))];
    const byId = new Map(cats.map((k) => [k.id, k]));
    const brandList = [...brands.values()];
    const top = [
      ...brandList.slice(0, month.merchants.length).map((b) => ({ type: "brand" as const, b })),
      ...catOrder.filter((id) => byId.has(id)).map((id) => ({ type: "category" as const, k: byId.get(id)! })),
    ];
    const rest = brandList.slice(month.merchants.length).map((b) => ({ type: "brand" as const, b }));
    return [...top, ...rest];
  }, [book]);

  const shown = useMemo(() => {
    if (!book) return [];
    const parentOf = new Map(book.categories.map((k) => [k.id, k.parent_id]));
    const nameOf = new Map(book.categories.map((k) => [k.id, k.name]));
    const q = query.trim().toLowerCase();
    const matches = (t: Txn) => {
      if (filter?.kind === "brand" && t.brand?.key !== filter.key) return false;
      if (filter?.kind === "category") {
        const id = t.category?.id;
        if (!id || (id !== filter.id && parentOf.get(id) !== filter.id)) return false;
      }
      if (!q) return true;
      return [t.memo, t.brand?.name, t.category?.name, nameOf.get(parentOf.get(t.category?.id ?? "") ?? ""), ...t.legs.map((l) => l.account_name)]
        .filter(Boolean)
        .some((s) => s!.toLowerCase().includes(q));
    };
    return book.transactions.filter(matches);
  }, [book, query, filter]);

  if (!book) return <Loading error={loadError} />;

  const isOn = (f: Filter) =>
    f?.kind === "brand"
      ? filter?.kind === "brand" && filter.key === f.key
      : f?.kind === "category"
        ? filter?.kind === "category" && filter.id === f.id
        : filter === null;
  const toggle = (f: Filter) => setFilter(isOn(f) ? null : f);
  // A picked chip further down stays visible while the list is folded.
  const visible = open ? chips : chips.filter((x, i) => i < FOLDED || isOn(x.type === "brand" ? { kind: "brand", key: x.b.key } : { kind: "category", id: x.k.id }));

  const header = (
    <View style={styles.header}>
      <TextInput
        style={[styles.search, { backgroundColor: c.card, color: c.text }]}
        placeholder="Search memo, shop or category"
        placeholderTextColor={c.muted}
        defaultValue={query}
        onChangeText={setQuery}
        clearButtonMode="while-editing"
        returnKeyType="search"
      />
      <ChipWrap>
        <Chip label="All" on={filter === null} onPress={() => setFilter(null)} />
        {visible.map((x) =>
          x.type === "brand" ? (
            <Chip
              key={`b-${x.b.key}`}
              label={x.b.name}
              on={isOn({ kind: "brand", key: x.b.key })}
              onPress={() => toggle({ kind: "brand", key: x.b.key })}
              left={<Mark brand={x.b} fallback="?" size={18} />}
            />
          ) : (
            <Chip
              key={`c-${x.k.id}`}
              label={x.k.name}
              left={<CategoryMark icon={x.k.icon} color={x.k.color} size={20} />}
              on={isOn({ kind: "category", id: x.k.id })}
              onPress={() => toggle({ kind: "category", id: x.k.id })}
            />
          ),
        )}
        {chips.length > FOLDED && (
          <Chip label={open ? "Fewer" : `+${chips.length - FOLDED} more`} onPress={() => setOpen(!open)} />
        )}
      </ChipWrap>
      {book.transactions.length >= MOST_ENTRIES && (
        <Text style={{ color: c.muted, fontSize: 13 }}>{`Showing your newest ${MOST_ENTRIES} entries. Older ones still count, and are in Profile › Export.`}</Text>
      )}
    </View>
  );

  return (
    <TxnList
      txns={shown}
      today={book.summary.as_of}
      header={header}
      empty={query || filter ? "Nothing matches." : "No transactions yet. Tap + to add one."}
    />
  );
}

const styles = StyleSheet.create({
  header: { padding: 16, paddingBottom: 0, gap: 12 },
  search: { fontSize: 16, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 12 },
});
