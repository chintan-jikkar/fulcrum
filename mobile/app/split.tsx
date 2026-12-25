// Split a bill you paid (D-078), phone version: the whole bill is shared by units, one each by
// default ("3 of us, I had 2 shares"). Review asks the server to work out each share (no money
// maths here, §6); Save writes your share as a spend and each friend's as a lend.
// ponytail: one shared item per bill; itemised splits ("water ×12 split 7/2/3, the rest mine")
// stay on the desktop site until someone asks for them here.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Chip, ChipWrap, Group, Mark, SectionTitle, accountFallback, Loading, ErrorText, CategoryMark } from "@/components/ui";
import { toMinor } from "@/lib/amount";
import { post, type Schemas } from "@/lib/api";
import { pickable, refreshBook, useBook } from "@/lib/book";
import { confirmOdd } from "@/lib/confirmOdd";
import { oddAmount } from "@/lib/oddAmount";
import { useColors } from "@/lib/theme";

type SplitOut = Schemas["SplitOut"];

function Stepper({ who, value, onChange, color }: { who: string; value: number; onChange: (n: number) => void; color: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Pressable accessibilityRole="button" onPress={() => onChange(Math.max(0, value - 1))} accessibilityLabel={`One share fewer for ${who}`} style={styles.step}>
        <Text style={{ color, fontSize: 24, fontWeight: "600" }}>−</Text>
      </Pressable>
      <Text accessibilityLabel={`${value} ${value === 1 ? "share" : "shares"} for ${who}`} style={{ color, fontSize: 17, fontWeight: "700", minWidth: 20, textAlign: "center" }}>{value}</Text>
      <Pressable accessibilityRole="button" onPress={() => onChange(Math.min(99, value + 1))} accessibilityLabel={`One share more for ${who}`} style={styles.step}>
        <Text style={{ color, fontSize: 24, fontWeight: "600" }}>+</Text>
      </Pressable>
    </View>
  );
}

export default function SplitScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [total, setTotal] = useState("");
  const [memo, setMemo] = useState("");
  const [funding, setFunding] = useState("");
  const [category, setCategory] = useState("");
  const [mine, setMine] = useState(1);
  const [units, setUnits] = useState<Record<string, number>>({}); // person id → shares
  const [review, setReview] = useState<SplitOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // set at once, so a second tap cannot open a second question

  if (!book) return <Loading error={loadError} />;

  // Any change after a review makes it stale.
  const stale = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setReview(null);
    setError(null);
  };
  const togglePerson = (id: string) =>
    stale(setUnits)(
      id in units ? Object.fromEntries(Object.entries(units).filter(([k]) => k !== id)) : { ...units, [id]: 1 },
    );

  const accounts = book.accounts.filter((a) => a.is_active && ["cash", "bank", "credit_card"].includes(a.subtype));
  const minor = toMinor(total);
  const friends = Object.entries(units).filter(([, n]) => n > 0);
  const missing =
    !minor
      ? "Enter the bill's total"
      : !funding
        ? "Choose what paid"
        : !category
          ? "Choose a category"
          : friends.length === 0
            ? "Pick who was in on it"
            : null;

  const send = (preview: boolean) =>
    post<SplitOut>("/transactions/split", {
      amount_minor: minor,
      occurred_on: book.summary.as_of,
      funding_id: funding,
      category_id: category,
      memo: memo.trim(),
      preview,
      items: [{ amount_minor: minor, my_units: mine, units: friends.map(([id, n]) => ({ counterparty_id: id, units: n })) }],
    });

  const go = async () => {
    if (missing || !minor) return setError(missing);
    if (running.current) return;
    running.current = true;
    // Saving only: the whole bill leaves the paying account.
    if (review && !(await confirmOdd(oddAmount(minor, accounts.find((x) => x.id === funding) ?? null)))) {
      running.current = false;
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!review) {
        setReview(await send(true));
      } else {
        await send(false);
        await refreshBook();
        router.back();
        return;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
    running.current = false;
  };

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12}>
          <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 17 }}>Cancel</Text>
        </Pressable>
        <Text maxFontSizeMultiplier={1.4} style={{ color: c.text, fontSize: 17, fontWeight: "700", flex: 1, textAlign: "center" }}>Split a bill</Text>
        <View style={{ width: 56 }} />
      </View>

      <View style={styles.amountRow}>
        <Text maxFontSizeMultiplier={1.3} style={[styles.dollar, { color: c.muted }]}>$</Text>
        <TextInput
          style={[styles.amount, { color: c.text }]}
            accessibilityLabel="Bill total in dollars"
            maxFontSizeMultiplier={1.3}
          defaultValue={total}
          onChangeText={stale(setTotal)}
          placeholder="0.00"
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
          autoFocus
        />
      </View>
      <Text style={{ color: c.muted, textAlign: "center", marginTop: -8 }}>The whole bill, as you paid it</Text>

      <SectionTitle>Who was in on it</SectionTitle>
      <ChipWrap>
        {book.people.map((p) => (
          <Chip key={p.id} label={p.name} on={p.id in units} onPress={() => togglePerson(p.id)} />
        ))}
      </ChipWrap>
      {book.people.length === 0 && <Text style={{ color: c.muted }}>Add people on the Friends tab first.</Text>}

      <SectionTitle>Shares</SectionTitle>
      <Group>
        <View style={styles.shareRow}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>Me</Text>
          <Stepper who="me" value={mine} onChange={stale(setMine)} color={c.a} />
        </View>
        {friends.map(([id, n]) => (
          <View key={id} style={[styles.shareRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>{book.people.find((p) => p.id === id)?.name}</Text>
            <Stepper who={book.people.find((p) => p.id === id)?.name ?? "them"} value={n} onChange={(v) => stale(setUnits)({ ...units, [id]: v })} color={c.a} />
          </View>
        ))}
      </Group>
      <Text style={[styles.note, { color: c.muted }]}>Everyone gets 1 share; add more for someone who had more.</Text>

      <SectionTitle>Paid from</SectionTitle>
      <ChipWrap>
        {accounts.map((a) => (
          <Chip
            key={a.id}
            label={a.last4 ? `${a.name} ••${a.last4}` : a.name}
            on={funding === a.id}
            onPress={() => stale(setFunding)(a.id)}
            left={<Mark brand={a.brand} fallback={accountFallback(a)} size={20} />}
          />
        ))}
      </ChipWrap>

      <SectionTitle>Category for your share</SectionTitle>
      <ChipWrap>
        {pickable(book.categories, "expense").map((k) => (
          <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => stale(setCategory)(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
        ))}
      </ChipWrap>

      <SectionTitle>Details</SectionTitle>
      <Group>
        <TextInput
          style={{ color: c.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 13 }}
          defaultValue={memo}
          onChangeText={stale(setMemo)}
          placeholder="What was it? (optional)"
          placeholderTextColor={c.muted}
        />
      </Group>

      {review && (
        <>
          <SectionTitle>Review</SectionTitle>
          <Group>
            <View style={styles.shareRow}>
              <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Your share (a spend)</Text>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{review.mine.display}</Text>
            </View>
            {review.shares.map((s) => (
              <View key={s.counterparty_id} style={[styles.shareRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
                <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{`${s.name} owes you`}</Text>
                <Text style={{ color: c.in, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{s.amount.display}</Text>
              </View>
            ))}
          </Group>
        </>
      )}

      {error && <ErrorText>{error}</ErrorText>}

      <Pressable
        accessibilityRole="button"
        onPress={go}
        disabled={busy}
        style={({ pressed }) => [styles.save, { backgroundColor: missing ? c.line : c.hero, opacity: pressed || busy ? 0.7 : 1 }]}
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={{ color: missing ? c.muted : "#fff", fontSize: 17, fontWeight: "700" }}>
            {missing ?? (review ? "Save the split" : "Review the shares")}
          </Text>
        )}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  amountRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 18 },
  dollar: { fontSize: 34, fontWeight: "600", marginRight: 4 },
  // A fixed minimum width: iOS keeps the empty field's width, which cut "12.50" off to "12…".
  amount: { fontSize: 52, fontWeight: "700", minWidth: 240, textAlign: "center", fontVariant: ["tabular-nums"] },
  shareRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12 },
  step: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  note: { fontSize: 13, marginTop: 8, marginHorizontal: 4 },
  save: { marginTop: 24, borderRadius: 14, paddingVertical: 16, alignItems: "center" },
});
