// One transaction: what it was, and what can change. Following §6, the amount, date and accounts
// are facts: only the memo, how it was paid and the category can be edited. To fix anything else,
// cross it out (the API calls it void; it stays in history) or "Fix and enter again", which opens the add sheet filled in.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Chip, ChipWrap, Group, SectionTitle, ErrorText, CategoryMark } from "@/components/ui";
import { post } from "@/lib/api";
import { pickable, refreshBook, useBook } from "@/lib/book";
import { openAdd, presetFrom, refundOfPreset, refundPreset } from "@/lib/preset";
import { METHODS, TEMPLATES } from "@/lib/templates";
import { useColors } from "@/lib/theme";
import { dayLabel, route, rowAmount, templateLabel } from "@/lib/txn";
import { dateText } from "@/lib/words";

/** Starts afresh when a link swaps the id, or when the data arrives after the screen: otherwise the
 *  boxes keep the other (or an empty) memo and Save would write it to this transaction. */
export default function TxnScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { book } = useBook();
  return <Detail key={`${id} ${!!book}`} id={id} />;
}

function Detail({ id }: { id: string }) {
  const c = useColors();
  const { book } = useBook();
  const txn = book?.transactions.find((t) => t.id === id);
  const [memo, setMemo] = useState(txn?.memo ?? "");
  const [method, setMethod] = useState(txn?.method ?? "");
  const [category, setCategory] = useState(txn?.category?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!book || !txn) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        {book ? <Text style={{ color: c.muted }}>This transaction is gone.</Text> : <ActivityIndicator />}
      </View>
    );
  }

  const voided = txn.voided_at !== null;
  const spec = TEMPLATES.find((t) => t.id === txn.template);
  // A linked refund takes its spend's category (D-010), so it has no picker.
  const kind = txn.refund_of_id ? undefined : spec?.category;
  const refundOf = refundOfPreset(txn.refund_of_id, book)?.label;
  const { text, tone } = rowAmount(txn);
  const preset = presetFrom(txn, book);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  // Send only what changed; method null clears it.
  const body: Record<string, unknown> = {};
  if (memo.trim() !== txn.memo) body.memo = memo.trim();
  if (method !== (txn.method ?? "")) body.method = method || null;
  if (kind && category !== (txn.category?.id ?? "")) body.category_id = category;
  const changed = Object.keys(body).length > 0;

  const save = () =>
    run(async () => {
      await post(`/transactions/${txn.id}`, body);
      await refreshBook();
      router.back();
    });

  const voidIt = (andReenter: boolean) =>
    Alert.alert(
      andReenter ? "Fix and enter again?" : "Cross out this entry?",
      andReenter
        ? "This entry is crossed out and stops counting. The add screen then opens filled in, so you can fix what was wrong and save it."
        : "It stays in your history but stops counting. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Cross out",
          style: "destructive",
          onPress: () =>
            run(async () => {
              await post(`/transactions/${txn.id}/void`);
              await refreshBook();
              router.back();
              if (andReenter && preset) setTimeout(() => openAdd(preset), 350);
            }),
        },
      ],
    );

  const facts: [string, string][] = [
    ["Type", templateLabel(txn.template)],
    ["Date", dayLabel(txn.occurred_on, book.summary.as_of) + (txn.occurred_on === book.summary.as_of ? "" : ` · ${dateText(txn.occurred_on)}`)],
    ["Accounts", route(txn) || "—"],
    ...(txn.brand ? ([["Shop", txn.brand.name]] as [string, string][]) : []),
    ...(refundOf ? ([["Refund of", refundOf]] as [string, string][]) : []),
    ...(txn.already_counted ? ([["Already in your balance", "Yes"]] as [string, string][]) : []),
    // Only once part of it has come back (an equality check, not money maths).
    ...(txn.refundable && txn.refundable.minor !== txn.amount.minor
      ? ([["Not yet refunded", txn.refundable.display]] as [string, string][])
      : []),
  ];

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12}>
          <Text style={{ color: c.a, fontSize: 17 }}>Close</Text>
        </Pressable>
        {!voided && changed ? (
          <Pressable accessibilityRole="button" onPress={save} hitSlop={12} disabled={busy}>
            <Text style={{ color: c.a, fontSize: 17, fontWeight: "700" }}>Save</Text>
          </Pressable>
        ) : (
          <View />
        )}
      </View>

      <Text style={[styles.amount, { color: voided ? c.muted : tone === "in" ? c.in : c.text, textDecorationLine: voided ? "line-through" : "none" }]} adjustsFontSizeToFit numberOfLines={1}>
        {text}
      </Text>
      <Text style={[styles.title, { color: c.text }]}>{txn.memo || templateLabel(txn.template)}</Text>
      {voided && <Text style={[styles.voided, { color: c.out }]}>Crossed out: kept in history, no longer counted</Text>}

      <Group style={{ marginTop: 18 }}>
        {facts.map(([k, v], i) => (
          <View key={k} style={[styles.fact, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
            <Text style={{ color: c.muted, fontSize: 15 }}>{k}</Text>
            <Text style={{ color: c.text, fontSize: 15, flexShrink: 1, textAlign: "right", marginLeft: "auto" }}>{v}</Text>
          </View>
        ))}
      </Group>

      {!voided && (
        <>
          <SectionTitle>Memo</SectionTitle>
          <Group>
            <TextInput
              style={[styles.input, { color: c.text }]}
              defaultValue={memo}
              onChangeText={setMemo}
              placeholder="What was it?"
              placeholderTextColor={c.muted}
            />
          </Group>

          {kind && (
            <>
              <SectionTitle>Category</SectionTitle>
              <ChipWrap>
                {pickable(book.categories, kind).map((k) => (
                  <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
                ))}
              </ChipWrap>
            </>
          )}

          <SectionTitle>How it was paid</SectionTitle>
          <ChipWrap>
            {METHODS.map(([value, label]) => (
              <Chip key={value} label={label} on={method === value} onPress={() => setMethod(value)} />
            ))}
          </ChipWrap>

          <Text style={[styles.note, { color: c.muted }]}>
            The amount, date and accounts can't be changed once saved. If one is wrong, use Fix and enter again.
          </Text>

          {error && <ErrorText>{error}</ErrorText>}

          <Group style={{ marginTop: 14 }}>
            {txn.refundable && txn.template === "spend" && (
              <Action label={`Refund… (${txn.refundable.display} left)`} color={c.a} line={c.line} onPress={() => { router.back(); setTimeout(() => openAdd(refundPreset(txn, book)), 350); }} />
            )}
            {preset && <Action label="Fix and enter again" color={c.a} line={c.line} onPress={() => voidIt(true)} />}
            <Action label="Cross out" color={c.out} line={c.line} onPress={() => voidIt(false)} last />
          </Group>
          {busy && <ActivityIndicator style={{ marginTop: 16 }} />}
        </>
      )}
    </ScrollView>
  );
}

function Action({ label, color, line, onPress, last }: { label: string; color: string; line: string; onPress: () => void; last?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.action, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: line }, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Text style={{ color, fontSize: 17, fontWeight: "500", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  page: { padding: 16, paddingBottom: 60 },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12, marginTop: 4 },
  amount: { fontSize: 44, fontWeight: "700", textAlign: "center", fontVariant: ["tabular-nums"], marginTop: 8 },
  title: { fontSize: 18, fontWeight: "600", textAlign: "center", marginTop: 4 },
  voided: { textAlign: "center", marginTop: 6, fontSize: 14, fontWeight: "600" },
  fact: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 16, rowGap: 2, paddingHorizontal: 14, paddingVertical: 12 },
  input: { fontSize: 16, paddingHorizontal: 14, paddingVertical: 13 },
  note: { fontSize: 13, marginTop: 16, marginHorizontal: 4, lineHeight: 18 },
  error: { marginTop: 14, fontSize: 15, textAlign: "center" },
  action: { paddingVertical: 15, paddingHorizontal: 14, alignItems: "center" },
});
