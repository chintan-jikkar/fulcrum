// Check an imported statement, then add it (docs/IMPORT.md). Nothing reaches the ledger until the
// button at the bottom. Every change goes to the server and the import is read again.
import { router, useLocalSearchParams } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { AlreadyCounted, useAlreadyCounted } from "@/components/AlreadyCounted";
import { useSubmit } from "@/components/Form";
import ImportRowSheet from "@/components/ImportRowSheet";
import { Button, ErrorText, Loading } from "@/components/ui";
import { get, post } from "@/lib/api";
import { type Book, refreshBook, useBook } from "@/lib/book";
import { addLabel, blocked, expiryDay, type ImportOut, type ImportRow, type RowEdit, unreadText } from "@/lib/importRow";
import { useColors } from "@/lib/theme";
import { templateLabel } from "@/lib/txn";

const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
const NEEDS = { category: "Needs a category", account: "Needs the other account", person: "Needs a person" };

export default function ImportScreen() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { book, error: bookError } = useBook();
  const [imp, setImp] = useState<ImportOut | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ImportRow | null>(null);
  const [toggling, setToggling] = useState<{ id: string; on: boolean } | null>(null);
  const { busy, error, run } = useSubmit();

  const load = useCallback(async () => setImp(await get<ImportOut>(`/imports/${id}`)), [id]);
  const reload = useCallback(() => {
    setLoadError(null);
    load().catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [load]);
  useEffect(reload, [reload]);
  const waiting = imp && !imp.committed_at ? imp.rows.filter((r) => r.included) : [];
  const counted = useAlreadyCounted(
    book?.accounts ?? [],
    waiting.map((r) => ({ day: r.occurred_on, ids: [imp?.account_id, r.other_account_id] })),
  );

  if (!book) return <Loading error={bookError} />;
  if (!imp) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        {loadError ? (
          <>
            <ErrorText>{loadError}</ErrorText>
            <Button label="Try again" onPress={reload} />
          </>
        ) : (
          <ActivityIndicator accessibilityLabel="Loading" />
        )}
      </View>
    );
  }

  const account = book.accounts.find((a) => a.id === imp.account_id);
  const adding = imp.rows.filter((r) => r.included).length;
  const duplicates = imp.rows.filter((r) => r.duplicate).length;
  const reason = imp.committed_at ? "This import was already added." : (blocked(imp.rows) ?? (counted.missing && `${counted.missing}.`));
  const done = () => router.dismissTo({ pathname: "/account/[id]", params: { id: imp.account_id } });

  const saveRow = async (rowId: string, changes: RowEdit) => {
    await post(`/imports/${id}/rows/${rowId}`, changes);
    await load();
  };
  const toggle = (row: ImportRow, on: boolean) =>
    run(async () => {
      setToggling({ id: row.id, on });
      try {
        await saveRow(row.id, { include: on });
      } finally {
        setToggling(null);
      }
    });
  const swap = () =>
    run(async () => {
      await post(`/imports/${id}/flip`);
      await load();
    });
  // Swapping resets every row's choices, so ask first when there is one to lose.
  const flip = () => {
    if (!imp.rows.some((r) => r.category_id || r.other_account_id || r.counterparty_id)) return swap();
    Alert.alert("Swap money in and out?", "Every row's type, category, account and person are reset.", [
      { text: "Cancel", style: "cancel" },
      { text: "Swap", style: "destructive", onPress: swap },
    ]);
  };
  const commit = () =>
    Alert.alert(`${addLabel(adding)}?`, `They are added to ${account?.name ?? "the account"} together.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Add",
        onPress: () =>
          run(async () => {
            await post(`/imports/${id}/commit`, counted.yes ? { already_counted: true } : undefined);
            counted.keep();
            await refreshBook();
            done();
          }),
      },
    ]);
  const discard = () =>
    Alert.alert("Discard this import?", "The rows that were read are deleted. Nothing is added.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () =>
          run(async () => {
            await post(`/imports/${id}/discard`);
            router.back();
          }),
      },
    ]);

  const header = (
    <View style={{ gap: 6, marginBottom: 12 }}>
      <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>{account?.name ?? "Statement"}</Text>
      <Text style={{ color: c.muted, fontSize: 14 }}>
        {`${adding} of ${imp.rows.length} rows will be added.`}
        {duplicates ? ` ${duplicates} may already be entered.` : ""}
        {` Kept until ${expiryDay(imp.expires_at)}.`}
      </Text>
      {imp.unread_lines > 0 && <Text style={{ color: c.warn, fontSize: 15, fontWeight: "600" }}>{unreadText(imp.unread_lines)}</Text>}
      {!imp.committed_at && <Button label="Money in and out are swapped" onPress={flip} disabled={busy} />}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={imp.rows}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        ListFooterComponent={imp.committed_at ? undefined : <Button label="Discard import" onPress={discard} disabled={busy} color={c.out} />}
        contentContainerStyle={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        renderItem={({ item }) => (
          <Row
            row={item}
            book={book}
            on={toggling?.id === item.id ? toggling.on : item.included}
            disabled={busy || !!imp.committed_at}
            onToggle={(on) => toggle(item, on)}
            onPress={() => setEditing(item)}
          />
        )}
      />
      <View style={[styles.bar, { backgroundColor: c.bg, borderTopColor: c.line }]}>
        {error && <ErrorText style={{ marginTop: 0 }}>{error}</ErrorText>}
        <AlreadyCounted counted={counted} after="after some of these rows" />
        {reason && <Text style={{ color: c.muted, fontSize: 13, textAlign: "center" }}>{reason}</Text>}
        <Button label={addLabel(adding)} filled onPress={commit} disabled={busy || !!reason} />
      </View>
      {editing && (
        <ImportRowSheet
          key={editing.id}
          row={editing}
          accountId={imp.account_id}
          book={book}
          onClose={() => setEditing(null)}
          onSave={(changes) => saveRow(editing.id, changes)}
        />
      )}
    </View>
  );
}

function Row({ row, book, on, disabled, onToggle, onPress }: {
  row: ImportRow;
  book: Book;
  on: boolean;
  disabled: boolean;
  onToggle: (on: boolean) => void;
  onPress: () => void;
}) {
  const c = useColors();
  const category = book.categories.find((k) => k.id === row.category_id);
  const other = book.accounts.find((a) => a.id === row.other_account_id);
  const person = book.people.find((p) => p.id === row.counterparty_id);
  const becomes = [templateLabel(row.template), category?.name, other?.name, person?.name].filter(Boolean).join(" · ");
  return (
    <View style={[styles.row, { backgroundColor: c.card }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Corrects this row"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.body, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={styles.line}>
          <Text style={{ color: c.muted, fontSize: 13 }}>{day(row.occurred_on)}</Text>
          <Text style={[styles.amount, { color: row.amount.minor > 0 ? c.in : c.text }]}>{row.amount.display}</Text>
        </View>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{row.description || "No description"}</Text>
        <Text style={{ color: c.muted, fontSize: 13 }}>{becomes}</Text>
        {row.duplicate && (
          <Badge
            icon={row.duplicate === "same" ? "doc.on.doc.fill" : "doc.on.doc"}
            text={row.duplicate === "same" ? "Duplicate: same as one you have" : "Likely duplicate: same amount, close date"}
            color={c.warn}
          />
        )}
        {on && row.needs && <Badge icon="exclamationmark.circle" text={NEEDS[row.needs]} color={c.out} />}
        {!on && <Badge icon="minus.circle" text="Left out" color={c.muted} />}
      </Pressable>
      <Switch
        value={on}
        onValueChange={onToggle}
        disabled={disabled}
        accessibilityLabel={`Add ${row.description || "this row"}, ${row.amount.display}, ${day(row.occurred_on)}`}
      />
    </View>
  );
}

function Badge({ icon, text, color }: { icon: SymbolViewProps["name"]; text: string; color: string }) {
  return (
    <View style={styles.badge}>
      {/* The words say it; without this VoiceOver adds the symbol's own name, "copy" or "remove". */}
      <View accessibilityElementsHidden>
        <SymbolView name={icon} size={13} tintColor={color} />
      </View>
      <Text style={{ color, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  page: { padding: 16 },
  heading: { fontSize: 20, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, padding: 12, marginBottom: 8 },
  body: { flex: 1, gap: 3 },
  line: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 12 },
  amount: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"], marginLeft: "auto" },
  badge: { flexDirection: "row", alignItems: "center", gap: 5 },
  bar: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 28, borderTopWidth: StyleSheet.hairlineWidth },
});
