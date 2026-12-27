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
import { saySaved } from "@/components/SavedBar";
import { Calendar, Chip, ChipWrap, Group, Mark, SectionTitle, accountFallback, Loading, ErrorText, CategoryMark } from "@/components/ui";
import { dayBefore, shortDay } from "@/lib/alreadyCounted";
import { toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { confirmOdd } from "@/lib/confirmOdd";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { askOtherName, type Picked, pickContact, saveFriend } from "@/lib/contacts";
import { checkDraft, type Draft, describeDraft, readPreset, worthKeeping } from "@/lib/draft";
import { deleteDraft, readDraft, writeDraft } from "@/lib/draftStore";
import { type Quick, readQuick } from "@/lib/fan";
import { easeLayout } from "@/lib/motion";
import { oddAmount, oddRepay } from "@/lib/oddAmount";
import type { Preset } from "@/lib/preset";
import { keepPicks, startPicks } from "@/lib/startPicks";
import { METHODS, TEMPLATES, type TemplateSpec } from "@/lib/templates";
import { useColors } from "@/lib/theme";
import { matchCard, readTap } from "@/lib/walletTap";
import { askFor } from "@/lib/words";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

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
  // Opened from "Refund…" or "Fix and enter again", or by a link from Shortcuts: start filled in.
  const params = useLocalSearchParams<{ preset?: string; tap?: string; quick?: string }>();
  const [resume, setResume] = useState<Draft | null>(null); // "Continue" on a half-finished entry
  if (!book) return <Loading error={error} />;
  // Only a sheet opened plainly from + keeps or offers a half-finished entry (D-117).
  const plain = params.preset === undefined && params.tap === undefined;
  const resumed = plain ? resume : null;
  // Held + (D-118): a continued draft shows the whole sheet again.
  const quick = plain && !resumed ? readQuick(params.quick) : undefined;
  // A second tap while the sheet is open starts it again with the new payment.
  return (
    <AddForm
      key={`${params.preset} ${params.tap} ${params.quick} ${!!resumed}`}
      book={book}
      preset={params.preset}
      tap={params.tap}
      quick={quick}
      resume={resumed}
      onContinue={setResume}
    />
  );
}

type FormProps = { book: Book; preset?: string; tap?: string; quick?: Quick; resume: Draft | null; onContinue: (draft: Draft) => void };

function AddForm({ book, preset, tap, quick, resume, onContinue }: FormProps) {
  const c = useColors();
  const plain = preset === undefined && tap === undefined;
  const check = (draft: Draft) =>
    checkDraft(draft, {
      accounts: book.accounts,
      people: book.people,
      categoryIds: (kind) => pickable(book.categories, kind).map((k) => k.id),
      today: book.summary.as_of,
    });
  const [p] = useState<Draft & { notice?: string }>(() => {
    if (resume) return check(resume);
    return typeof tap === "string" ? tapPreset(tap, book) : readPreset(preset);
  });
  // Read once, so typing a new entry does not change what the card says.
  const [offer, setOffer] = useState(() => (plain && !resume ? readDraft() : null));
  const [first] = useState(() => TEMPLATES.find((t) => t.id === (quick ?? p.template)) ?? TEMPLATES[0]);
  const [templateId, setTemplateId] = useState(first.id);
  const [short, setShort] = useState(!!quick); // no type chips until "Other types"
  const [amount, setAmount] = useState(p.amount ?? "");
  const picksFor = (t: TemplateSpec) =>
    startPicks(t, book.transactions, book.accounts, t.category ? pickable(book.categories, t.category).map((k) => k.id) : []);
  // Opened empty, start as last time (D-113). A preset or Wallet tap is left as it came: an
  // unmatched card must stay a question.
  const [start] = useState(() => (plain && !resume ? picksFor(first) : p));
  const [a, setA] = useState(start.a ?? "");
  const [b, setB] = useState(start.b ?? "");
  const [category, setCategory] = useState(start.category ?? "");
  const [person, setPerson] = useState(p.person ?? "");
  const [newPerson, setNewPerson] = useState(p.newPerson ?? "");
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
  // What the boxes hold right now. Closing or saving straight after typing can come before the
  // state has caught up: "12.50" was once kept as "1".
  const typed = useRef({ amount, memo, newPerson });
  const own = useRef(!plain || !!resume); // the picks are the user's or the entry's, not our guess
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
    const to = TEMPLATES.find((t) => t.id === id)!;
    const next = own.current
      ? keepPicks(to, { a, b, category }, book.accounts, to.category ? pickable(book.categories, to.category).map((k) => k.id) : [])
      : picksFor(to);
    setTemplateId(id);
    setA(next.a);
    setB(next.b);
    setCategory(next.category);
    setRefundOf(undefined); // another type unlinks the refund
  };

  const pickA = (id: string) => {
    own.current = true;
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
            ? askFor(spec.a.label)
            : spec.b && !b
              ? askFor(spec.b.label)
              : pickCategory && !category
                ? "Choose a category"
                : !ISO_DAY.test(day)
                  ? "Choose a day"
                  : counted.missing;

  // An error stays until something on the sheet changes or Save is tapped again.
  useEffect(() => {
    setError(null);
  }, [templateId, amount, a, b, category, person, newPerson, memo, method, date, refundOf, counted.answer]);

  // Keep what is half typed, so it survives a crash or iOS closing the app (D-117).
  const ownsDraft = useRef(!!resume); // this sheet wrote or resumed the kept one
  const recorded = useRef(false); // saved: nothing may write the draft again
  const keep = useRef(() => {});
  keep.current = () => {
    if (!plain || recorded.current) return;
    const draft: Draft = {
      template: templateId,
      a,
      b,
      category,
      person,
      newPerson: spec.person && person === "new" ? typed.current.newPerson : "",
      amount: typed.current.amount,
      memo: typed.current.memo,
      method,
      date: day, // the day itself, so tomorrow it is still the right one
      counted: counted.tapped,
    };
    if (worthKeeping(draft)) {
      writeDraft(draft);
      ownsDraft.current = true;
      if (offer) easeLayout();
      setOffer(null);
    } else if (ownsDraft.current) {
      deleteDraft();
      ownsDraft.current = false;
    }
  };
  useEffect(() => keep.current(), [templateId, amount, a, b, category, person, newPerson, memo, method, day, counted.tapped]);
  useEffect(() => () => keep.current(), []); // closing: with the last letters typed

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
    typed.current.newPerson = pick.name;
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
    if (missing) return setError(missing);
    const minor = toMinor(typed.current.amount);
    if (!minor) return setError("Enter an amount");
    if (running.current) return;
    running.current = true;
    // The account the money leaves. Already in the balance: the balance will not change.
    const fromId = spec.id === "card_payment" ? b : ["spend", "transfer", "lend", "repay_friend"].includes(spec.id) ? a : "";
    const from = counted.yes ? null : (book.accounts.find((x) => x.id === fromId) ?? null);
    // Money for a new friend has no position yet; the name is only for the question.
    const friend = book.people.find((p) => p.id === person);
    const owed = book.summary.friends.find((f) => f.counterparty_id === person)?.position ?? null;
    if (!(await confirmOdd(oddAmount(minor, from) ?? oddRepay(spec.id, minor, friend?.name ?? "This person", owed)))) {
      running.current = false;
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let personId = person;
      if (spec.person && person === "new") {
        const id = await saveFriend(book.people, typed.current.newPerson, picked);
        if (id === null) {
          setSaving(false);
          running.current = false;
          return askOtherName(picked!, fill); // then they tap Save again
        }
        personId = id;
        setPerson(personId); // a retry after a later failure must not create them twice
      }
      // Field names match the Python request models; the server rejects anything extra.
      const { id } = await post<{ id: string }>(`/transactions/${spec.id}`, {
        amount_minor: minor,
        occurred_on: day,
        memo: typed.current.memo.trim(),
        [spec.a.key]: a,
        ...(spec.b && { [spec.b.key]: b }),
        ...(pickCategory && { category_id: category }),
        ...(linked && { refund_of_id: linked.id }),
        ...(spec.person && { counterparty_id: personId }),
        ...(method && { method }),
        ...(counted.yes && { already_counted: true }),
      });
      recorded.current = true;
      if (ownsDraft.current) deleteDraft();
      counted.keep();
      await refreshBook();
      router.back();
      saySaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      running.current = false;
    }
  };

  // Hands what is typed to the receipt screen. This sheet's kept draft goes, so it is not offered
  // back after the receipt is saved.
  const toReceipt = () => {
    recorded.current = true;
    if (ownsDraft.current) deleteDraft();
    router.replace({
      pathname: "/receipt",
      params: { amount: typed.current.amount, account: a, date: date ?? "", memo: typed.current.memo, method, category },
    });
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
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.4} style={[styles.topTitle, { color: c.text }]}>{short ? (quick === "spend" ? "Spend" : "Income") : "Add transaction"}</Text>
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
        {offer && (
          <Group style={styles.offer}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Finish your last entry?</Text>
            <Text style={{ color: c.muted, fontSize: 14, marginTop: 4 }}>{describeDraft(check(offer))}</Text>
            <View style={styles.offerButtons}>
              <Pressable accessibilityRole="button" onPress={() => onContinue(offer)} style={styles.offerButton}>
                <Text style={{ color: c.a, fontSize: 16, fontWeight: "700" }}>Continue</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  deleteDraft();
                  easeLayout();
                  setOffer(null);
                }}
                style={styles.offerButton}
              >
                <Text style={{ color: c.muted, fontSize: 16, fontWeight: "600" }}>Discard</Text>
              </Pressable>
            </View>
          </Group>
        )}
        {short ? (
          <Pressable accessibilityRole="button" onPress={() => { easeLayout(); setShort(false); }} style={styles.otherTypes}>
            <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>Other types</Text>
          </Pressable>
        ) : (
          <>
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
          </>
        )}
        {p.notice && <Text style={[styles.blurb, { color: c.warn }]}>{p.notice}</Text>}

        <View style={styles.amountRow}>
          <Text maxFontSizeMultiplier={1.3} style={[styles.dollar, { color: c.muted }]}>$</Text>
          <TextInput
            style={[styles.amount, { color: c.text }]}
            accessibilityLabel="Amount in dollars"
            maxFontSizeMultiplier={1.3}
            defaultValue={amount}
            onChangeText={(t) => { typed.current.amount = t; setAmount(t); }}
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
                onChangeText={(t) => { typed.current.newPerson = t; setNewPerson(t); }}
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
                <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => { own.current = true; setCategory(k.id); }} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
              ))}
            </ChipWrap>
            {plain && spec.id === "spend" && (
              <Pressable accessibilityRole="button" onPress={toReceipt} style={styles.contacts}>
                <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>Several categories on one receipt</Text>
              </Pressable>
            )}
          </>
        )}

        <SectionTitle>Details</SectionTitle>
        <Group>
          <TextInput
            style={[styles.input, { color: c.text }]}
            defaultValue={memo}
            onChangeText={(t) => { typed.current.memo = t; setMemo(t); }}
            placeholder="What was it? (optional)"
            placeholderTextColor={c.muted}
          />
        </Group>

        <SectionTitle>Date</SectionTitle>
        <ChipWrap>
          <Chip label="Today" on={!other && day === today} onPress={() => { setPickDay(false); setDate(null); }} />
          <Chip label="Yesterday" on={!other && day === dayBefore(today)} onPress={() => { setPickDay(false); setDate(dayBefore(today)); }} />
          <Chip label="Another day" on={other} onPress={() => setPickDay(true)} />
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
  offer: { paddingHorizontal: 14, paddingTop: 12, marginBottom: 14 },
  offerButtons: { flexDirection: "row", gap: 24 },
  offerButton: { height: 44, justifyContent: "center" },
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
  otherTypes: { alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
  contacts: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
});
