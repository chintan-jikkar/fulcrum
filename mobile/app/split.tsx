// Split a bill you paid (D-078, D-125), phone version: the whole bill is shared by units, one
// each by default ("3 of us, I had 2 shares"). Parts shared differently are taken out first and
// the main section becomes the rest. Check asks the server to work out each share (no money maths
// here, §6); Save writes your share as a spend and each friend's as a lend.
import { router } from "expo-router";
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

type SplitOut = Schemas["SplitOut"];
// Shares by person id, plus "me". Not there, or 0, means left out.
type Units = Record<string, number>;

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

const friendsIn = (units: Units) =>
  Object.entries(units)
    .filter(([id, n]) => id !== "me" && n > 0)
    .map(([id, n]) => ({ counterparty_id: id, units: n }));

/** Tap a name: in with 1 share, or out again. */
const toggle = (units: Units, id: string): Units =>
  id in units ? Object.fromEntries(Object.entries(units).filter(([k]) => k !== id)) : { ...units, [id]: 1 };

export default function SplitScreen() {
  const { book, error } = useBook();
  if (!book) return <Loading error={error} />;
  return <SplitForm book={book} />;
}

function SplitForm({ book }: { book: Book }) {
  const c = useColors();
  const accounts = book.accounts.filter((a) => a.is_active && ["cash", "bank", "credit_card"].includes(a.subtype));
  const today = book.summary.as_of;

  const [total, setTotal] = useState("");
  const [memo, setMemo] = useState("");
  const [funding, setFunding] = useState("");
  const [category, setCategory] = useState("");
  const [mine, setMine] = useState(1);
  const [units, setUnits] = useState<Units>({}); // the main section: friends only
  // `id` keeps each text box with its part when one is removed.
  const [parts, setParts] = useState<{ id: number; amount: string; units: Units }[]>([]);
  const nextId = useRef(0);
  const [date, setDate] = useState<string | null>(null); // null = today
  const [pickDay, setPickDay] = useState(false);
  // The server's answer, kept with the request it answered.
  const [checked, setChecked] = useState<{ key: string; out: SplitOut } | null>(null);
  const { busy, error, setError, run } = useSubmit();

  const day = date ?? today;
  const other = pickDay || (day !== today && day !== dayBefore(today));
  const counted = useAlreadyCounted(book.accounts, [{ day, ids: [funding] }]);

  const minor = toMinor(total);
  const friends = friendsIn(units);
  const anyFriend = friends.length > 0 || parts.some((x) => friendsIn(x.units).length > 0);
  const missing = !minor
    ? "Enter the bill's total"
    : parts.some((x) => !toMinor(x.amount))
      ? "Enter an amount for each part"
      : parts.some((x) => !Object.values(x.units).some((n) => n > 0))
        ? "Choose who shared each part"
        : !anyFriend
          ? "Pick who was in on it"
          : parts.length > 0 && !mine && friends.length === 0
            ? "Pick who shared the rest of the bill"
            : !funding
              ? "Choose what paid"
              : !category
                ? "Choose a category"
                : counted.missing;

  const body = {
    amount_minor: minor,
    occurred_on: day,
    funding_id: funding,
    category_id: category,
    ...(counted.yes && { already_counted: true }),
    items: [
      // With parts, the main section is "the rest": the server takes the parts off the total.
      { amount_minor: parts.length ? null : minor, my_units: mine, units: friends },
      ...parts.map((x) => ({ amount_minor: toMinor(x.amount), my_units: x.units.me ?? 0, units: friendsIn(x.units) })),
    ],
  };
  // Any change but the memo gives a new key, so an answer for an older one is no longer shown or saved.
  const key = JSON.stringify(body);
  const review = checked?.key === key ? checked.out : null;
  useEffect(() => setError(null), [key, setError]);

  const go = () => {
    if (missing || !minor) return setError(missing);
    run(async () => {
      const send = { ...body, memo: memo.trim() };
      if (!review) {
        setChecked({ key, out: await post<SplitOut>("/transactions/split", { ...send, preview: true }) });
        return;
      }
      // The whole bill leaves the paying account, unless the balance already has it.
      const from = counted.yes ? null : (accounts.find((a) => a.id === funding) ?? null);
      if (!(await confirmOdd(oddAmount(minor, from)))) return;
      await post("/transactions/split", send);
      counted.keep();
      await refreshBook();
      router.back();
    });
  };

  const setPart = (id: number, change: Partial<(typeof parts)[number]>) =>
    setParts((now) => now.map((x) => (x.id === id ? { ...x, ...change } : x)));
  const name = (id: string) => (id === "me" ? "Me" : (book.people.find((p) => p.id === id)?.name ?? "them"));
  const line = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line };
  const shareRow = (id: string, who: string, value: number, onChange: (n: number) => void, first?: boolean) => (
    <View key={id} style={[styles.shareRow, !first && line]}>
      <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", flex: 1 }}>{name(id)}</Text>
      <Stepper who={who} value={value} onChange={onChange} color={c.a} />
    </View>
  );

  return (
    <FormSheet title="Split a bill" onSave={go} saveLabel={review ? "Save" : "Check"} busy={busy} error={error}>
      <View style={styles.amountRow}>
        <Text maxFontSizeMultiplier={1.3} style={[styles.dollar, { color: c.muted }]}>$</Text>
        <TextInput
          style={[styles.amount, { color: c.text }]}
          accessibilityLabel="Bill total in dollars"
          maxFontSizeMultiplier={1.3}
          defaultValue={total}
          onChangeText={setTotal}
          placeholder="0.00"
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
          autoFocus
        />
      </View>
      <Text style={{ color: c.muted, textAlign: "center", marginTop: -8 }}>The whole bill, as you paid it, tip included</Text>

      {/* Up here, by the button that now says Save, so it is seen before it is saved. */}
      {review && (
        <>
          <SectionTitle>Check, then Save</SectionTitle>
          <Group>
            <View style={styles.shareRow}>
              <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>Your share (a spend)</Text>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{review.mine.display}</Text>
            </View>
            {review.shares.map((s) => (
              <View key={s.counterparty_id} style={[styles.shareRow, line]}>
                <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{`${s.name} owes you`}</Text>
                <Text style={{ color: c.in, fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{s.amount.display}</Text>
              </View>
            ))}
          </Group>
        </>
      )}

      <SectionTitle>{parts.length ? "The rest of the bill" : "Who was in on it"}</SectionTitle>
      <ChipWrap>
        {book.people.map((p) => (
          <Chip key={p.id} label={p.name} on={p.id in units} onPress={() => setUnits(toggle(units, p.id))} />
        ))}
      </ChipWrap>
      {book.people.length === 0 && <Text style={{ color: c.muted }}>Add people on the Friends tab first.</Text>}

      <SectionTitle>Shares</SectionTitle>
      <Group>
        {shareRow("me", "me", mine, setMine, true)}
        {Object.entries(units).map(([id, n]) => shareRow(id, name(id), n, (v) => setUnits({ ...units, [id]: v })))}
      </Group>
      <Note>Everyone gets 1 share; add more for someone who had more.</Note>

      {parts.map((x, i) => (
        <View key={x.id}>
          <SectionTitle>{`Part ${i + 1}`}</SectionTitle>
          <Group style={{ marginBottom: 8 }}>
            <TextInput
              style={[styles.input, { color: c.text }]}
              accessibilityLabel={`Amount of part ${i + 1} in dollars`}
              defaultValue={x.amount}
              onChangeText={(amount) => setPart(x.id, { amount })}
              placeholder="Amount of this part"
              placeholderTextColor={c.muted}
              keyboardType="decimal-pad"
            />
          </Group>
          <ChipWrap>
            {["me", ...book.people.map((p) => p.id)].map((id) => (
              <Chip key={id} label={name(id)} on={id in x.units} onPress={() => setPart(x.id, { units: toggle(x.units, id) })} />
            ))}
          </ChipWrap>
          {Object.keys(x.units).length > 0 && (
            <Group style={{ marginTop: 8 }}>
              {Object.entries(x.units).map(([id, n], k) =>
                shareRow(id, `${id === "me" ? "me" : name(id)} in part ${i + 1}`, n, (v) => setPart(x.id, { units: { ...x.units, [id]: v } }), k === 0),
              )}
            </Group>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove part ${i + 1}`} onPress={() => setParts(parts.filter((y) => y.id !== x.id))} style={styles.link}>
            <Text style={{ color: c.muted, fontSize: 15, fontWeight: "600" }}>Remove</Text>
          </Pressable>
        </View>
      ))}
      {/* 19 parts and the rest: the server takes 20 items. */}
      {parts.length < 19 && (
        <Pressable accessibilityRole="button" onPress={() => setParts([...parts, { id: nextId.current++, amount: "", units: {} }])} style={styles.link}>
          <Text style={{ color: c.a, fontSize: 16, fontWeight: "600" }}>Part of it was shared differently</Text>
        </Pressable>
      )}
      <Note>For example drinks not everyone had, or something only yours.</Note>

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

      <SectionTitle>Category for your share</SectionTitle>
      <ChipWrap>
        {pickable(book.categories, "expense").map((k) => (
          <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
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

      {!review && <Note>{missing ?? "Tap Check to see each share before saving."}</Note>}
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
  shareRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12 },
  step: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
});
