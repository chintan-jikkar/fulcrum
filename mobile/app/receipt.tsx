// One receipt across several categories (D-123): the total, then a category and amount per part;
// the last part is whatever is left. Check asks the server for each part's amount (no money maths
// here, §6); Save writes a spend per part.
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { AlreadyCounted, useAlreadyCounted } from "@/components/AlreadyCounted";
import { FormSheet, Note, useSubmit } from "@/components/Form";
import { Calendar, CategoryMark, Chip, ChipWrap, Group, Loading, Mark, SectionTitle, accountFallback } from "@/components/ui";
import { dayBefore } from "@/lib/alreadyCounted";
import { toMinor } from "@/lib/amount";
import { post, type Schemas } from "@/lib/api";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { confirmOdd } from "@/lib/confirmOdd";
import { oddAmount } from "@/lib/oddAmount";
import { useColors } from "@/lib/theme";

type ReceiptOut = Schemas["ReceiptOut"];
// What the add sheet had typed, handed over as route params.
type Params = { amount?: string; account?: string; date?: string; memo?: string; method?: string; category?: string };

export default function ReceiptScreen() {
  const { book, error } = useBook();
  if (!book) return <Loading error={error} />;
  return <ReceiptForm book={book} />;
}

function ReceiptForm({ book }: { book: Book }) {
  const c = useColors();
  const p = useLocalSearchParams<Params>();
  const accounts = book.accounts.filter((a) => a.is_active && ["cash", "bank", "credit_card"].includes(a.subtype));
  const categories = pickable(book.categories, "expense");
  const today = book.summary.as_of;

  const [total, setTotal] = useState(p.amount ?? "");
  // `id` keeps each text box with its row when one is removed.
  const [rows, setRows] = useState(() => [
    { id: 0, category: p.category ?? "", amount: "" },
    { id: 1, category: "", amount: "" },
  ]);
  const nextId = useRef(2);
  const [funding, setFunding] = useState(() => accounts.find((a) => a.id === p.account)?.id ?? "");
  const [date, setDate] = useState<string | null>(p.date || null); // null = today
  const [pickDay, setPickDay] = useState(false);
  const [memo, setMemo] = useState(p.memo ?? "");
  // The server's answer, kept with the request it answered.
  const [checked, setChecked] = useState<{ key: string; out: ReceiptOut } | null>(null);
  const { busy, error, setError, run } = useSubmit();

  const day = date ?? today;
  const other = pickDay || (day !== today && day !== dayBefore(today));
  const counted = useAlreadyCounted(book.accounts, [{ day, ids: [funding] }]);

  const minor = toMinor(total);
  const missing = !minor
    ? "Enter the receipt's total"
    : rows.some((r) => !r.category)
      ? "Choose a category for each part"
      : rows.slice(0, -1).some((r) => !toMinor(r.amount))
        ? "Enter an amount for each part"
        : !funding
          ? "Choose what paid"
          : counted.missing;

  const body = {
    amount_minor: minor,
    occurred_on: day,
    funding_id: funding,
    memo: memo.trim(),
    ...(p.method && { method: p.method }),
    ...(counted.yes && { already_counted: true }),
    parts: rows.map((r, i) => ({ category_id: r.category, amount_minor: i === rows.length - 1 ? null : toMinor(r.amount) })),
  };
  // Any change gives a new key, so an answer for an older one is no longer shown or saved.
  const key = JSON.stringify(body);
  const review = checked?.key === key ? checked.out : null;
  useEffect(() => setError(null), [key, setError]);

  const go = () => {
    if (missing || !minor) return setError(missing);
    run(async () => {
      if (!review) {
        setChecked({ key, out: await post<ReceiptOut>("/transactions/receipt", { ...body, preview: true }) });
        return;
      }
      // Already in the balance: the balance will not change.
      const from = counted.yes ? null : (accounts.find((a) => a.id === funding) ?? null);
      if (!(await confirmOdd(oddAmount(minor, from)))) return;
      await post("/transactions/receipt", body);
      counted.keep();
      await refreshBook();
      router.back();
    });
  };

  const setRow = (id: number, change: Partial<(typeof rows)[number]>) =>
    setRows((now) => now.map((r) => (r.id === id ? { ...r, ...change } : r)));

  return (
    <FormSheet title="One receipt" onSave={go} saveLabel={review ? "Save" : "Check"} busy={busy} error={error}>
      <View style={styles.amountRow}>
        <Text maxFontSizeMultiplier={1.3} style={[styles.dollar, { color: c.muted }]}>$</Text>
        <TextInput
          style={[styles.amount, { color: c.text }]}
          accessibilityLabel="Receipt total in dollars"
          maxFontSizeMultiplier={1.3}
          defaultValue={total}
          onChangeText={setTotal}
          placeholder="0.00"
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
          autoFocus={!p.amount}
        />
      </View>

      {/* Up here, by the button that now says Save, so it is seen before it is saved. */}
      {review && (
        <>
          <SectionTitle>Check, then Save</SectionTitle>
          <Group>
            {review.parts.map((s, i) => (
              <View key={s.category_id} style={[styles.partRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
                <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{s.name}</Text>
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{s.amount.display}</Text>
              </View>
            ))}
          </Group>
        </>
      )}

      {rows.map((r, i) => {
        const rest = i === rows.length - 1;
        return (
          <View key={r.id}>
            <SectionTitle>{rest ? `Part ${i + 1}: the rest` : `Part ${i + 1}`}</SectionTitle>
            <ChipWrap>
              {/* Once picked, only the pick stays, so a long receipt fits; tap it to choose again.
                  A category another part has is not offered: the server refuses it twice. */}
              {categories.filter((k) => (r.category ? k.id === r.category : rows.every((x) => x.category !== k.id))).map((k) => (
                <Chip key={k.id} label={k.label} on={r.category === k.id} onPress={() => setRow(r.id, { category: r.category ? "" : k.id })} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
              ))}
            </ChipWrap>
            {!rest && (
              <Group style={{ marginTop: 8 }}>
                <TextInput
                  style={[styles.input, { color: c.text }]}
                  accessibilityLabel={`Amount of part ${i + 1} in dollars`}
                  defaultValue={r.amount}
                  onChangeText={(amount) => setRow(r.id, { amount })}
                  placeholder="Amount of this part"
                  placeholderTextColor={c.muted}
                  keyboardType="decimal-pad"
                />
              </Group>
            )}
            {rows.length > 2 && (
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove part ${i + 1}`} onPress={() => setRows(rows.filter((x) => x.id !== r.id))} style={styles.link}>
                <Text style={{ color: c.muted, fontSize: 15, fontWeight: "600" }}>Remove</Text>
              </Pressable>
            )}
          </View>
        );
      })}
      {rows.length < 20 && (
        <Pressable accessibilityRole="button" onPress={() => setRows([...rows, { id: nextId.current++, category: "", amount: "" }])} style={styles.link}>
          <Text style={{ color: c.a, fontSize: 16, fontWeight: "600" }}>Add another category</Text>
        </Pressable>
      )}

      <SectionTitle>Paid from</SectionTitle>
      <ChipWrap>
        {accounts.map((a) => (
          <Chip
            key={a.id}
            label={a.last4 ? `${a.name} ••${a.last4}` : a.name}
            on={funding === a.id}
            onPress={() => setFunding(a.id)}
            left={<Mark brand={a.brand} fallback={accountFallback(a)} size={20} />}
          />
        ))}
      </ChipWrap>

      <SectionTitle>Date</SectionTitle>
      <ChipWrap>
        <Chip label="Today" on={!other && day === today} onPress={() => { setPickDay(false); setDate(null); }} />
        <Chip label="Yesterday" on={!other && day === dayBefore(today)} onPress={() => { setPickDay(false); setDate(dayBefore(today)); }} />
        <Chip label="Another day" on={other} onPress={() => setPickDay(true)} />
      </ChipWrap>
      {other && <Calendar value={day} max={today} onChange={setDate} />}

      <AlreadyCounted counted={counted} />

      <SectionTitle>Details</SectionTitle>
      <Group>
        <TextInput
          style={[styles.input, { color: c.text }]}
          defaultValue={memo}
          onChangeText={setMemo}
          placeholder="What was it? (optional)"
          placeholderTextColor={c.muted}
        />
      </Group>

      {!review && <Note>{missing ?? "Tap Check to see each part before saving."}</Note>}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  amountRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 18 },
  dollar: { fontSize: 34, fontWeight: "600", marginRight: 4 },
  // A fixed minimum width: iOS keeps the empty field's width, which cut "12.50" off to "12…".
  amount: { fontSize: 52, fontWeight: "700", minWidth: 240, textAlign: "center", fontVariant: ["tabular-nums"] },
  input: { fontSize: 16, paddingHorizontal: 14, paddingVertical: 13 },
  link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  partRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12 },
});
