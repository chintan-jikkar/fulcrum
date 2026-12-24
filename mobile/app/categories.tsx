// Profile › Categories (D-080): add, rename, nest one level, archive and restore.
// The server enforces every rule (unique names per kind, one level, same kind as the parent);
// this page only shows its message when it says no.
import { Stack } from "expo-router";
import { useState } from "react";
import { ActionSheetIOS, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Chip, ChipWrap, Group, SectionTitle, Loading } from "@/components/ui";
import { type Category, post } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";

type Kind = Category["kind"];

async function act(path: string, body?: object) {
  try {
    await post(path, body);
    await refreshBook();
  } catch (e) {
    Alert.alert("Couldn't do that", e instanceof Error ? e.message : String(e));
  }
}

const ask = (title: string, onName: (name: string) => void, start = "") =>
  Alert.prompt(title, undefined, (name) => name?.trim() && onName(name.trim()), "plain-text", start);

export default function CategoriesScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [kind, setKind] = useState<Kind>("expense");
  if (!book) return <Loading error={loadError} />;

  const all = book.categories.filter((k) => k.kind === kind);
  const parents = all.filter((k) => !k.parent_id);
  const children = (id: string) => all.filter((k) => k.parent_id === id);

  const options = (k: Category) => {
    const top = !k.parent_id;
    const parent = book.categories.find((p) => p.id === k.parent_id);
    const items: [string, () => void][] = k.is_archived
      ? [["Restore", () => act(`/categories/${k.id}/unarchive`)]]
      : [
          ["Rename", () => ask(`Rename ${k.name}`, (name) => act(`/categories/${k.id}`, { name }), k.name)],
          ...(top ? ([["Add subcategory", () => ask(`New subcategory of ${k.name}`, (name) => act("/categories", { name, kind, parent_id: k.id }))]] as [string, () => void][]) : []),
          ...(!top ? ([["Move to top level", () => act(`/categories/${k.id}`, { parent_id: null })]] as [string, () => void][]) : []),
          [top && children(k.id).length ? "Archive (and its subcategories)" : "Archive", () => act(`/categories/${k.id}/archive`)],
        ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: parent ? `${parent.name} › ${k.name}` : k.name,
        message: k.is_archived ? "Archived: kept on past transactions, hidden from pickers." : undefined,
        options: [...items.map(([label]) => label), "Cancel"],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: k.is_archived ? undefined : items.length - 1,
      },
      (i) => items[i]?.[1](),
    );
  };

  const row = (k: Category, sub: boolean, first: boolean) => (
    <Pressable
      accessibilityRole="button"
      key={k.id}
      onPress={() => options(k)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : c.card, paddingLeft: sub ? 34 : 14 },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      <Text style={{ color: k.is_archived ? c.muted : c.text, fontSize: 16, flex: 1 }}>
        {sub ? `› ${k.name}` : k.name}
      </Text>
      {k.is_archived && <Text style={{ color: c.muted, fontSize: 13 }}>archived</Text>}
    </Pressable>
  );

  const ordered = parents.flatMap((p) => [{ k: p, sub: false }, ...children(p.id).map((k) => ({ k, sub: true }))]);
  const live = ordered.filter((x) => !x.k.is_archived);
  const gone = ordered.filter((x) => x.k.is_archived);

  return (
    <>
      <Stack.Screen
        options={{
          title: "Categories",
          headerRight: () => (
            <Pressable accessibilityRole="button" onPress={() => ask(`New ${kind} category`, (name) => act("/categories", { name, kind }))} hitSlop={12}>
              <Text maxFontSizeMultiplier={1.3} style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Add</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
        <ChipWrap>
          <Chip label="Spending" on={kind === "expense"} onPress={() => setKind("expense")} />
          <Chip label="Income" on={kind === "income"} onPress={() => setKind("income")} />
        </ChipWrap>
        <Group style={{ marginTop: 14 }}>{live.map((x, i) => row(x.k, x.sub, i === 0))}</Group>
        {live.length === 0 && <Text style={{ color: c.muted, textAlign: "center", marginTop: 16 }}>None yet. Tap Add.</Text>}
        {gone.length > 0 && (
          <>
            <SectionTitle>Archived</SectionTitle>
            <Group>{gone.map((x, i) => row(x.k, x.sub, i === 0))}</Group>
          </>
        )}
        <Text style={[styles.note, { color: c.muted }]}>
          Tap a category to rename it, add a subcategory or archive it. Archiving only stops new use; past transactions keep their label.
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  row: { flexDirection: "row", alignItems: "center", paddingRight: 14, paddingVertical: 13 },
  note: { fontSize: 13, marginTop: 16, marginHorizontal: 4, lineHeight: 18 },
});
