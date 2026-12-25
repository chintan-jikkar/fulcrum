// Add a transaction: a sheet that slides up from the + button.
// Pick what happened (spend, income, ...), type the amount, tap the accounts. The Python service
// checks every rule; this screen only shows its message when it says no.
// Text fields use defaultValue (the phone owns the text while typing) so fast typing never drops
// letters; onChangeText still keeps a copy in state for saving.
import { router, useLocalSearchParams } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { AlreadyCounted, useAlreadyCounted } from "@/components/AlreadyCounted";
import { Calendar, Chip, ChipWrap, Group, Mark, SectionTitle, accountFallback, Loading, ErrorText, CategoryMark } from "@/components/ui";
import { shortDay } from "@/lib/alreadyCounted";
import { toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { confirmOdd } from "@/lib/confirmOdd";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { askOtherName, type Picked, pickContact, saveFriend } from "@/lib/contacts";
import { oddAmount } from "@/lib/oddAmount";
import type { Preset } from "@/lib/preset";
import { startPicks } from "@/lib/startPicks";
import { METHODS, TEMPLATES, type TemplateSpec } from "@/lib/templates";
import { useColors } from "@/lib/theme";
import { matchCard, readTap } from "@/lib/walletTap";

/** "2026-12-20" → the day before, as "2026-12-19". Calendar arithmetic, not money. */
function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  return t.toISOString().slice(0, 10);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A link from outside can carry anything here, so what cannot be read is ignored. */
function readPreset(text?: string): Preset {
  try {
    const kept = Object.entries(JSON.parse(text ?? "{}") ?? {}).filter(([k, v]) => {
      if (k === "counted") return typeof v === "boolean";
      if (k !== "refundOf") return typeof v === "string" && (k !== "date" || ISO_DAY.test(v));
      const spend = v as Preset["refundOf"];
      return typeof spend?.id === "string" && typeof spend.label === "string";
    });
    return Object.fromEntries(kept) as Preset;
  } catch {
    return {};
  }
}

/** A spend from a Wallet tap (lib/walletTap.ts), with the category this shop had last time. */
function tapPreset(text: string, book: Book): Preset & { notice: string } {
  const tap = readTap(text);
  const live = book.accounts.filter((x) => x.is_active && TEMPLATES[0].a.subtypes.includes(x.subtype));
  const before = tap.shop
    ? book.transactions.find((t) => t.template === "spend" && !t.voided_at && t.category && t.memo.toLowerCase() === tap.shop.toLowerCase())
    : undefined;
  const category = pickable(book.categories, "expense").find((k) => k.id === before?.category?.id)?.id;
  const unread = tap.amount ? "" : tap.shownAmount ? ` Wallet said "${tap.shownAmount}": type the amount in dollars.` : " Wallet gave no amount.";
  return {
    template: "spend",
    a: matchCard(live, tap.card)?.id,
    amount: tap.amount,
    memo: tap.shop,
    category,
    method: "card",
    notice: `From a Wallet tap. Nothing is saved until you save it, so cancel if the payment was declined.${unread}`,
  };
}

export default function AddScreen() {
  const { book, error } = useBook();
  // Opened from "Refund…" or "Void and enter again", or by a link from Shortcuts: start filled in.
  const params = useLocalSearchParams<{ preset?: string; tap?: string }>();
  if (!book) return <Loading error={error} />;
  // A second tap while the sheet is open starts it again with the new payment.
  return <AddForm key={`${params.preset} ${params.tap}`} book={book} preset={params.preset} tap={params.tap} />;
}

function AddForm({ book, preset, tap }: { book: Book; preset?: string; tap?: string }) {
  const c = useColors();
  const [p] = useState<Preset & { notice?: string }>(() => (typeof tap === "string" ? tapPreset(tap, book) : readPreset(preset)));
  const [templateId, setTemplateId] = useState(
    TEMPLATES.find((t) => t.id === p.template)?.id ?? TEMPLATES[0].id,
  );
  const [amount, setAmount] = useState(p.amount ?? "");
  const picksFor = (t: TemplateSpec) =>
    startPicks(t, book.transactions, book.accounts, t.category ? pickable(book.categories, t.category).map((k) => k.id) : []);
  // Opened empty, start as last time (D-113). A preset or Wallet tap is left as it came: an
  // unmatched card must stay a question.
  const [start] = useState(() => (preset === undefined && tap === undefined ? picksFor(TEMPLATES[0]) : p));
  const [a, setA] = useState(start.a ?? "");
  const [b, setB] = useState(start.b ?? "");
  const [category, setCategory] = useState(start.category ?? "");
  const [person, setPerson] = useState(p.person ?? "");
  const [newPerson, setNewPerson] = useState("");
  const [picks, setPicks] = useState(0); // counts contact picks, to refresh the name field
  const [picked, setPicked] = useState<Picked | null>(null); // the contact the name came from
  const [memo, setMemo] = useState(p.memo ?? "");
  const [method, setMethod] = useState(p.method ?? "");
  const [date, setDate] = useState<string | null>(p.date ?? null); // null = today
  const [pickDay, setPickDay] = useState(false); // "Other…" tapped: show the calendar
  // A refund linked to its spend takes the spend's category (D-010), so no picker.
  const [refundOf, setRefundOf] = useState(p.refundOf);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const running = useRef(false); // set at once, so a second tap cannot open a second question

  const spec = TEMPLATES.find((t) => t.id === templateId)!;
  const linked = spec.id === "refund" ? refundOf : undefined;
  const pickCategory = spec.category && !linked;
  const categories = useMemo(
    () => (spec.category ? pickable(book.categories, spec.category) : []),
    [book, spec.category],
  );

  const today = book.summary.as_of;
  const day = date ?? today;
  const other = pickDay || (day !== today && day !== dayBefore(today));
  const live = book.accounts.filter((x) => x.is_active);
  const optionsFor = (subtypes: string[], except?: string) =>
    live.filter((x) => subtypes.includes(x.subtype) && x.id !== except);

  const choose = (id: typeof templateId) => {
    if (id === templateId) return;
    const next = picksFor(TEMPLATES.find((t) => t.id === id)!);
    setTemplateId(id);
    setA(next.a);
    setB(next.b);
    setCategory(next.category);
    setRefundOf(undefined); // another type unlinks the refund
  };

  const pickA = (id: string) => {
    setA(id);
    if (id === b) setB("");
    // Paying a card starts from the bank it is tied to (D-075); it can still be changed.
    const linked = book.accounts.find((x) => x.id === id)?.credit?.linked_bank_id;
    if (templateId === "card_payment" && linked) setB(linked);
  };

  const counted = useAlreadyCounted(book.accounts, [{ day, ids: [a, spec.b ? b : undefined] }], p.counted);

  // What is still missing, in the order the screen asks for it.
  const amountMinor = toMinor(amount);
  const missing =
    amountMinor === null || amountMinor === 0
      ? "Enter an amount"
      : spec.person && !person
        ? "Choose a person"
        : spec.person && person === "new" && !newPerson.trim()
          ? "Type the new person's name"
          : !a
            ? `Choose ${spec.a.label.toLowerCase()}`
            : spec.b && !b
              ? `Choose ${spec.b.label.toLowerCase()}`
              : pickCategory && !category
                ? "Choose a category"
                : !ISO_DAY.test(day)
                  ? "Date must look like 2026-12-20"
                  : counted.missing;

  // An error stays until something on the sheet changes or Save is tapped again.
  useEffect(() => {
    setError(null);
  }, [templateId, amount, a, b, category, person, newPerson, memo, method, date, refundOf, counted.answer]);

  // What Save will record, shown under the top bar.
  const nameOf = (id: string) => book.accounts.find((x) => x.id === id)?.name;
  const accountIds = spec.id === "card_payment" ? [b, a] : [a, spec.b ? b : ""]; // the way the money goes
  const summary = [
    accountIds.map(nameOf).filter(Boolean).join(" → "),
    pickCategory && categories.find((k) => k.id === category)?.label,
    spec.person && (person === "new" ? newPerson.trim() : book.people.find((x) => x.id === person)?.name),
    day !== today && ISO_DAY.test(day) && shortDay(day),
  ]
    .filter(Boolean)
    .join(" · ");

  const fill = (pick: Picked) => {
    setPicked(pick);
    setNewPerson(pick.name);
    setPicks((n) => n + 1);
  };

  const fromContacts = async () => {
    try {
      const pick = await pickContact();
      if (pick) fill(pick);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const save = async () => {
    if (missing || amountMinor === null) return setError(missing);
    if (running.current) return;
    running.current = true;
    // The account the money leaves. Already in the balance: the balance will not change.
    const fromId = spec.id === "card_payment" ? b : ["spend", "transfer", "lend", "repay_friend"].includes(spec.id) ? a : "";
    const from = counted.yes ? null : (book.accounts.find((x) => x.id === fromId) ?? null);
    if (!(await confirmOdd(oddAmount(amountMinor, from)))) {
      running.current = false;
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let personId = person;
      if (spec.person && person === "new") {
        const id = await saveFriend(book.people, newPerson, picked);
        if (id === null) {
          setSaving(false);
          running.current = false;
          return askOtherName(picked!, fill); // then they tap Save again
        }
        personId = id;
        setPerson(personId); // a retry after a later failure must not create them twice
      }
      // Field names match the Python request models; the server rejects anything extra.
      await post(`/transactions/${spec.id}`, {
        amount_minor: amountMinor,
        occurred_on: day,
        memo: memo.trim(),
        [spec.a.key]: a,
        ...(spec.b && { [spec.b.key]: b }),
        ...(pickCategory && { category_id: category }),
        ...(linked && { refund_of_id: linked.id }),
        ...(spec.person && { counterparty_id: personId }),
        ...(method && { method }),
        ...(counted.yes && { already_counted: true }),
      });
      counted.keep();
      await refreshBook();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      running.current = false;
    }
  };

  const accountChips = (subtypes: string[], value: string, onPick: (id: string) => void, except?: string) => {
    const list = optionsFor(subtypes, except);
    if (list.length === 0) return <Text style={{ color: c.muted }}>No matching accounts yet.</Text>;
    return (
      <ChipWrap>
        {list.map((x) => (
          <Chip
            key={x.id}
            label={x.last4 ? `${x.name} ••${x.last4}` : x.name}
            on={value === x.id}
            onPress={() => onPick(x.id)}
            left={<Mark brand={x.brand} fallback={accountFallback(x)} size={20} />}
          />
        ))}
      </ChipWrap>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {/* outside the scroll view, so Save is always in reach */}
      <View style={styles.header}>
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.barButton}>
            <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 17 }}>Cancel</Text>
          </Pressable>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.4} style={[styles.topTitle, { color: c.text }]}>Add transaction</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Save" onPress={save} disabled={saving} style={[styles.barButton, { alignItems: "flex-end" }]}>
            {saving ? <ActivityIndicator /> : <Text maxFontSizeMultiplier={1.4} style={{ color: missing ? c.muted : c.a, fontSize: 17, fontWeight: "700" }}>Save</Text>}
          </Pressable>
        </View>
        {error ? (
          <ErrorText style={styles.status}>{error}</ErrorText>
        ) : (
          <Text style={[styles.status, { color: c.muted }]}>{missing ?? summary}</Text>
        )}
      </View>
      <ScrollView
        style={{ flex: 1 }}
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.page}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ChipWrap>
          {TEMPLATES.map((t) => (
            <Chip
              key={t.id}
              label={t.label}
              on={t.id === templateId}
              onPress={() => choose(t.id)}
              left={
                <SymbolView
                  name={t.icon as SymbolViewProps["name"]}
                  size={15}
                  tintColor={t.id === templateId ? "#fff" : c.a}
                />
              }
            />
          ))}
        </ChipWrap>
        <Text style={[styles.blurb, { color: c.muted }]}>{spec.blurb}</Text>
        {p.notice && <Text style={[styles.blurb, { color: c.warn }]}>{p.notice}</Text>}

        <View style={styles.amountRow}>
          <Text maxFontSizeMultiplier={1.3} style={[styles.dollar, { color: c.muted }]}>$</Text>
          <TextInput
            style={[styles.amount, { color: c.text }]}
            accessibilityLabel="Amount in dollars"
            maxFontSizeMultiplier={1.3}
            defaultValue={amount}
            onChangeText={setAmount}
            placeholder="0.00"
            placeholderTextColor={c.muted}
            keyboardType="decimal-pad"
            autoFocus={!p.amount || !p.notice}
          />
        </View>

        {spec.person && (
          <>
            <SectionTitle>Person</SectionTitle>
            <ChipWrap>
              {book.people.map((p) => (
                <Chip key={p.id} label={p.name} on={person === p.id} onPress={() => setPerson(p.id)} />
              ))}
              <Chip label="+ New" on={person === "new"} onPress={() => setPerson("new")} />
            </ChipWrap>
            {person === "new" && (
              <TextInput
                key={picks} // the field keeps its own text, so remount it after a contact is picked
                accessibilityLabel="Their name"
                style={[styles.input, { color: c.text, backgroundColor: c.card, marginTop: 8 }]}
                defaultValue={newPerson}
                onChangeText={setNewPerson}
                placeholder="Their name"
                placeholderTextColor={c.muted}
              />
            )}
            {person === "new" && (
              <Pressable onPress={fromContacts} accessibilityRole="button" accessibilityLabel="Choose from contacts" style={styles.contacts}>
                <Text style={{ color: c.a, fontSize: 16, fontWeight: "600" }}>Choose from contacts</Text>
              </Pressable>
            )}
          </>
        )}

        <SectionTitle>{spec.a.label}</SectionTitle>
        {accountChips(spec.a.subtypes, a, pickA)}

        {spec.b && (
          <>
            <SectionTitle>{spec.b.label}</SectionTitle>
            {accountChips(spec.b.subtypes, b, setB, a)}
          </>
        )}

        {linked && (
          <>
            <SectionTitle>Refund of</SectionTitle>
            <Group style={{ padding: 14, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text style={{ color: c.text, flex: 1, fontSize: 15 }}>{linked.label}</Text>
              <Pressable accessibilityRole="button" onPress={() => setRefundOf(undefined)} hitSlop={10}>
                <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>Unlink</Text>
              </Pressable>
            </Group>
          </>
        )}

        {pickCategory && (
          <>
            <SectionTitle>Category</SectionTitle>
            <ChipWrap>
              {categories.map((k) => (
                <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
              ))}
            </ChipWrap>
          </>
        )}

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

        <SectionTitle>Date</SectionTitle>
        <ChipWrap>
          <Chip label="Today" on={!other && day === today} onPress={() => { setPickDay(false); setDate(null); }} />
          <Chip label="Yesterday" on={!other && day === dayBefore(today)} onPress={() => { setPickDay(false); setDate(dayBefore(today)); }} />
          <Chip label="Other…" on={other} onPress={() => setPickDay(true)} />
        </ChipWrap>
        {other && <Calendar value={day} max={today} onChange={setDate} />}

        <AlreadyCounted counted={counted} />

        <SectionTitle>How it was paid</SectionTitle>
        <ChipWrap>
          {METHODS.map(([value, label]) => (
            <Chip key={value} label={label} on={method === value} onPress={() => setMethod(value)} />
          ))}
        </ChipWrap>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  header: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 8 },
  topBar: { flexDirection: "row", alignItems: "center", gap: 8 },
  barButton: { minWidth: 76, minHeight: 44, justifyContent: "center" },
  topTitle: { fontSize: 17, fontWeight: "700", flex: 1, textAlign: "center" },
  status: { marginTop: 0, fontSize: 14, textAlign: "center" },
  blurb: { fontSize: 14, marginTop: 10, marginLeft: 4 },
  amountRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 18 },
  dollar: { fontSize: 34, fontWeight: "600", marginRight: 4 },
  // A fixed minimum width: iOS keeps the empty field's width, which cut "12.50" off to "12…".
  amount: { fontSize: 52, fontWeight: "700", minWidth: 240, textAlign: "center", fontVariant: ["tabular-nums"] },
  input: { fontSize: 16, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 12 },
  contacts: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
});
