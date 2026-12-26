// Add or change a category: name, icon and colour, and merging it into another one (D-080).
import { router, useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { Field, FormSheet, useSubmit } from "@/components/Form";
import { Button, Chip, ChipWrap, Group, Loading, SectionTitle, CategoryMark } from "@/components/ui";
import { type Category, post } from "@/lib/api";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { COLORS, colorName, ICONS, onColor } from "@/lib/looks";
import { useColors } from "@/lib/theme";

type Params = { id?: string; kind?: Category["kind"]; parent?: string };

export default function CategoryEdit() {
  const { book, error } = useBook();
  const params = useLocalSearchParams<Params>();
  if (!book) return <Loading error={error} />;
  return <Form key={params.id} book={book} {...params} />;
}

function Form({ book, id, kind = "expense", parent }: Params & { book: Book }) {
  const c = useColors();
  // Taken once, so the sheet does not change under you when the book reloads after a merge.
  const [editing] = useState(() => book.categories.find((k) => k.id === id));
  const [name, setName] = useState(editing?.name ?? "");
  const [icon, setIcon] = useState(editing?.icon ?? null);
  const [color, setColor] = useState(editing?.color ?? null);
  const [parentId, setParentId] = useState(editing?.parent_id ?? null);
  const [merging, setMerging] = useState(false);
  const { busy, error, setError, run } = useSubmit();
  const parentName = book.categories.find((k) => k.id === parent)?.name;
  const targets = editing ? pickable(book.categories, editing.kind).filter((k) => k.id !== editing.id) : [];

  // One level only: a category with its own subcategories cannot go inside another (the server refuses it).
  const parents =
    editing && !editing.is_archived && !book.categories.some((k) => k.parent_id === editing.id)
      ? book.categories.filter((k) => k.kind === editing.kind && !k.parent_id && !k.is_archived && k.id !== editing.id)
      : [];

  const done = async () => {
    await refreshBook();
    router.back();
  };

  const save = () =>
    run(async () => {
      if (!name.trim()) return setError("Give it a name.");
      if (!editing) {
        await post("/categories", { name: name.trim(), kind, icon, color, ...(parent && { parent_id: parent }) });
      } else {
        // Send only what changed; null clears the icon or colour.
        const body: Record<string, string | null> = {};
        if (name.trim() !== editing.name) body.name = name.trim();
        if (icon !== editing.icon) body.icon = icon;
        if (color !== editing.color) body.color = color;
        if (parentId !== editing.parent_id) body.parent_id = parentId;
        if (Object.keys(body).length) await post(`/categories/${editing.id}`, body);
      }
      await done();
    });

  const merge = (into: { id: string; label: string }) =>
    Alert.alert(
      `Merge ${editing!.name} into ${into.label}?`,
      `Everything filed under ${editing!.name} moves to ${into.label}, and ${editing!.name} is archived. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Merge",
          style: "destructive",
          onPress: () =>
            run(async () => {
              try {
                await post(`/categories/${editing!.id}/merge`, { into_id: into.id });
              } catch (e) {
                // An alert, because the sheet's error line is out of sight this far down.
                return Alert.alert("Couldn't merge", e instanceof Error ? e.message : String(e));
              }
              await done();
            }),
        },
      ],
    );

  const choice = (key: string, label: string, on: boolean, onPress: () => void, fill: string, child: React.ReactNode) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.choice, { borderColor: on ? c.text : "transparent" }]}
    >
      <View style={[styles.swatch, { backgroundColor: fill }]}>{child}</View>
    </Pressable>
  );

  return (
    <FormSheet title={editing ? "Edit category" : parentName ? "New subcategory" : `New ${kind} category`} onSave={save} busy={busy} error={error}>
      <View style={styles.preview}>
        <CategoryMark icon={icon} color={color} size={56} />
      </View>
      <Group>
        <Field label="Name" value={name} onText={setName} autoFocus={!editing} />
      </Group>

      {parents.length > 0 && (
        <>
          <SectionTitle>Inside</SectionTitle>
          <ChipWrap>
            <Chip label="Nothing, on its own" on={parentId === null} onPress={() => setParentId(null)} />
            {parents.map((k) => (
              <Chip key={k.id} label={k.name} on={parentId === k.id} onPress={() => setParentId(k.id)} />
            ))}
          </ChipWrap>
        </>
      )}

      <SectionTitle>Icon</SectionTitle>
      <View style={styles.grid}>
        {choice("none", "No icon", icon === null, () => setIcon(null), c.card, <SymbolView name="nosign" size={18} tintColor={c.muted} />)}
        {Object.entries(ICONS).map(([key, symbol]) =>
          choice(key, `${key} icon`, icon === key, () => setIcon(key), c.card, <SymbolView name={symbol} size={18} tintColor={c.text} />),
        )}
      </View>

      <SectionTitle>Colour</SectionTitle>
      <View style={styles.grid}>
        {choice("none", "No colour", color === null, () => setColor(null), c.card, <SymbolView name="nosign" size={18} tintColor={c.muted} />)}
        {COLORS.map(([hex]) =>
          choice(hex, colorName(hex), color === hex, () => setColor(hex), hex, color === hex && <SymbolView name="checkmark" size={16} tintColor={onColor(hex)} />),
        )}
      </View>

      {editing && !editing.is_archived && targets.length > 0 && (
        <>
          <Button label="Merge into another category" onPress={() => setMerging(!merging)} disabled={busy} />
          {merging && (
            <>
              <SectionTitle>Merge into</SectionTitle>
              <ChipWrap>
                {targets.map((k) => (
                  <Chip key={k.id} label={k.label} onPress={() => merge(k)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
                ))}
              </ChipWrap>
            </>
          )}
        </>
      )}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  preview: { alignItems: "center", minHeight: 56, marginVertical: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  choice: { width: 48, height: 48, borderRadius: 14, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  swatch: { width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center" },
});
