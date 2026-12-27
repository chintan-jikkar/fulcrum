// Track a new recurring payment: a subscription, transit pass, rent… (D-079). Nothing posts by itself; on the due
// date it shows as a reminder with Paid / Skip.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Calendar, Chip, ChipWrap, Group, Mark, SectionTitle, accountFallback, Loading, ErrorText, CategoryMark } from "@/components/ui";
import { toMinor } from "@/lib/amount";
import { post, type Rule } from "@/lib/api";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";

const CADENCES: [string, string][] = [
  ["monthly", "Monthly"],
  ["yearly", "Yearly"],
  ["weekly", "Weekly"],
];
const REMIND: [number, string][] = [
  [0, "On the day"],
  [1, "1 day before"],
  [3, "3 days before"],
  [7, "A week before"],
];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** With an `id`, the same form changes that payment. It waits for the book, so the boxes start filled in. */
export default function SubscriptionScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { book, error } = useBook();
  if (!book) return <Loading error={error} />;
  return <SubscriptionForm key={id ?? "new"} book={book} rule={book.rules.find((r) => r.id === id)} />;
}

function SubscriptionForm({ book, rule }: { book: Book; rule?: Rule }) {
  const c = useColors();
  const [name, setName] = useState(rule?.name ?? "");
  const [amount, setAmount] = useState(rule ? rule.amount.display.replace("$", "") : "");
  const [funding, setFunding] = useState(rule?.funding_id ?? "");
  const [category, setCategory] = useState(rule?.category_id ?? "");
  const [cadence, setCadence] = useState<string>(rule?.cadence ?? "monthly");
  const [picked, setNext] = useState(rule?.next_due_on ?? "");
  const next = picked || book.summary.as_of; // today until another day is picked
  const [remind, setRemind] = useState(rule?.remind_days ?? 3);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accounts = book.accounts.filter((a) => a.is_active && ["cash", "bank", "credit_card"].includes(a.subtype));
  const minor = toMinor(amount);
  const missing = !name.trim()
    ? "Give it a name"
    : !minor
      ? "Enter the amount"
      : !funding
        ? "Choose what pays it"
        : !category
          ? "Choose a category"
          : !ISO_DAY.test(next)
            ? "Next date must look like 2026-12-20"
            : null;

  const save = async () => {
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    try {
      await post(rule ? `/recurring/${rule.id}` : "/recurring", {
        name: name.trim(),
        amount_minor: minor,
        funding_id: funding,
        category_id: category,
        cadence,
        // Only when changed: a date sent also becomes its day of the month, so "the 31st" edited in February would stay on the 28th.
        ...(next !== rule?.next_due_on && { next_due_on: next }),
        remind_days: remind,
      });
      await refreshBook();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12}>
          <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 17 }}>Cancel</Text>
        </Pressable>
        <Text maxFontSizeMultiplier={1.4} style={{ color: c.text, fontSize: 17, fontWeight: "700", flex: 1, textAlign: "center" }}>{rule ? "Change recurring payment" : "New recurring payment"}</Text>
        <View style={{ width: 56 }} />
      </View>

      <Group style={{ marginTop: 12 }}>
        <TextInput
          style={[styles.input, { color: c.text }]}
          defaultValue={name}
          onChangeText={setName}
          placeholder="Name (Netflix, transit pass, rent…)"
          placeholderTextColor={c.muted}
          autoFocus={!rule}
        />
        <TextInput
          style={[styles.input, { color: c.text, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
          defaultValue={amount}
          onChangeText={setAmount}
          placeholder="Amount, e.g. 15.49"
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
        />
      </Group>

      <SectionTitle>How often</SectionTitle>
      <ChipWrap>
        {CADENCES.map(([v, l]) => (
          <Chip key={v} label={l} on={cadence === v} onPress={() => setCadence(v)} />
        ))}
      </ChipWrap>

      <SectionTitle>Next charge</SectionTitle>
      {next !== "" && <Calendar value={next} min={rule && rule.next_due_on < book.summary.as_of ? rule.next_due_on : book.summary.as_of} onChange={setNext} />}

      <SectionTitle>Remind me</SectionTitle>
      <ChipWrap>
        {REMIND.map(([v, l]) => (
          <Chip key={v} label={l} on={remind === v} onPress={() => setRemind(v)} />
        ))}
      </ChipWrap>

      <SectionTitle>Paid from</SectionTitle>
      <ChipWrap>
        {accounts.map((a) => (
          <Chip
            key={a.id}
            label={a.name}
            on={funding === a.id}
            onPress={() => setFunding(a.id)}
            left={<Mark brand={a.brand} fallback={accountFallback(a)} size={20} />}
          />
        ))}
      </ChipWrap>

      <SectionTitle>Category</SectionTitle>
      <ChipWrap>
        {pickable(book.categories, "expense").map((k) => (
          <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
        ))}
      </ChipWrap>

      {error && <ErrorText>{error}</ErrorText>}
      <Pressable
        accessibilityRole="button"
        onPress={save}
        disabled={busy}
        style={({ pressed }) => [styles.save, { backgroundColor: missing ? c.line : c.hero, opacity: pressed || busy ? 0.7 : 1 }]}
      >
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: missing ? c.muted : "#fff", fontSize: 17, fontWeight: "700" }}>{missing ?? (rule ? "Save changes" : "Start tracking")}</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  input: { fontSize: 16, paddingHorizontal: 14, paddingVertical: 13 },
  save: { marginTop: 24, borderRadius: 14, paddingVertical: 16, alignItems: "center" },
});
