// Add an account (with its opening balance, CLAUDE.md §4 `opening`) or edit one.
// Cards also get a limit, due and statement days, last four digits and the bank that pays them.
// The server checks every rule; this only shows its message when it says no.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";

import { Field, FormSheet } from "@/components/Form";
import { Chip, ChipWrap, Group, Mark, SectionTitle, accountFallback, Loading } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { type Account, post } from "@/lib/api";
import { bpsText, toBps } from "@/lib/apr";
import { refreshBook, useBook } from "@/lib/book";
import { confirmOdd } from "@/lib/confirmOdd";
import { oddLimit } from "@/lib/oddAmount";
import { useColors } from "@/lib/theme";

type Kind = "cash" | "bank" | "credit_card";
const KINDS: [Kind, string][] = [
  ["bank", "Bank account"],
  ["credit_card", "Credit card"],
  ["cash", "Cash"],
];

export default function AccountForm({ editing }: { editing?: Account }) {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const credit = editing?.credit;
  const [kind, setKind] = useState<Kind>((editing?.subtype as Kind) ?? "bank");
  const [name, setName] = useState(editing?.name ?? "");
  const [opening, setOpening] = useState("");
  const [limit, setLimit] = useState(plain(credit?.limit?.display));
  const [dueDay, setDueDay] = useState(credit?.due_day ? String(credit.due_day) : "");
  const [statementDay, setStatementDay] = useState(credit?.statement_day ? String(credit.statement_day) : "");
  const [apr, setApr] = useState(credit?.apr_bps != null ? bpsText(credit.apr_bps) : "");
  const [last4, setLast4] = useState(editing?.last4 ?? "");
  const [paidFrom, setPaidFrom] = useState(credit?.linked_bank_id ?? "");
  const [created, setCreated] = useState<string | null>(null); // a failed opening balance must not create the account twice
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // set at once, so a second tap cannot open a second question

  if (!book) return <Loading error={loadError} />;
  const isCard = kind === "credit_card";
  const banks = book.accounts.filter((a) => a.is_active && a.subtype === "bank");

  const day = (s: string) => (s.trim() ? Number.parseInt(s, 10) : null);
  const validDay = (s: string) => !s.trim() || (/^\d{1,2}$/.test(s.trim()) && day(s)! >= 1 && day(s)! <= 31);

  const save = async () => {
    const openingMinor = opening.trim() ? toMinor(opening) : 0;
    const limitMinor = isCard && limit.trim() ? toMinor(limit) : null;
    if (!name.trim()) return setError("Give it a name.");
    if (openingMinor === null || (isCard && limit.trim() && limitMinor === null)) return setError("Enter amounts like 1500.00.");
    if (!validDay(dueDay) || !validDay(statementDay)) return setError("Days are 1 to 31.");
    if (last4 && !/^\d{4}$/.test(last4)) return setError("Last four digits: exactly 4 numbers.");
    const aprBps = isCard ? toBps(apr) : null;
    if (aprBps === undefined) return setError("Interest rate: 0 to 100, like 24.99.");
    if (running.current) return;
    running.current = true;
    // New card: what was typed as owed. Edit: what the server says is owed, if the limit changed.
    const question = !isCard
      ? null
      : !editing
        ? oddLimit(limitMinor || null, openingMinor) // a limit of 0 is not sent
        : limit !== plain(credit?.limit?.display)
          ? oddLimit(limitMinor, editing.balance.minor)
          : null;
    if (!(await confirmOdd(question))) {
      running.current = false;
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        // Send only what changed.
        const body: Record<string, unknown> = {};
        if (name.trim() !== editing.name) body.name = name.trim();
        if ((last4 || null) !== (editing.last4 ?? null)) body.last4 = last4 || null;
        if (isCard) {
          if (limit !== plain(credit?.limit?.display)) body.limit_minor = limitMinor;
          if (day(dueDay) !== (credit?.due_day ?? null)) body.due_day = day(dueDay);
          if (day(statementDay) !== (credit?.statement_day ?? null)) body.statement_day = day(statementDay);
          if (aprBps !== (credit?.apr_bps ?? null)) body.apr_bps = aprBps;
          if ((paidFrom || null) !== (credit?.linked_bank_id ?? null)) body.linked_bank_id = paidFrom || null;
        }
        if (Object.keys(body).length) await post(`/accounts/${editing.id}`, body);
      } else {
        let id = created;
        if (!id) {
          id = (
            await post<Account>("/accounts", {
              name: name.trim(),
              subtype: kind,
              ...(last4 && { last4 }),
              ...(isCard && limitMinor && { limit_minor: limitMinor }),
              ...(isCard && day(dueDay) && { due_day: day(dueDay) }),
              ...(isCard && day(statementDay) && { statement_day: day(statementDay) }),
              ...(aprBps !== null && { apr_bps: aprBps }),
              ...(isCard && paidFrom && { linked_bank_id: paidFrom }),
            })
          ).id;
          setCreated(id);
        }
        if (openingMinor > 0) {
          // For a card the opening amount is what's owed; the service turns it the right way.
          await post("/transactions/opening", { account_id: id, amount_minor: openingMinor, occurred_on: book.summary.as_of });
        }
      }
      await refreshBook();
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      running.current = false;
    }
  };

  return (
    <FormSheet title={editing ? "Edit account" : "Add account"} onSave={save} busy={busy} error={error}>
      {!editing && (
        <>
          <SectionTitle>Type</SectionTitle>
          <ChipWrap>
            {KINDS.map(([k, label]) => (
              <Chip key={k} label={label} on={kind === k} onPress={() => setKind(k)} />
            ))}
          </ChipWrap>
        </>
      )}

      <SectionTitle>Details</SectionTitle>
      <Group>
        <Field label="Name" value={name} onText={setName} placeholder={isCard ? "Chase Sapphire" : kind === "cash" ? "Wallet" : "Chase Checking"} autoFocus={!editing} />
        {!editing && <Field label={isCard ? "Owed today" : "Balance today"} value={opening} onText={setOpening} placeholder="0.00" keyboardType="decimal-pad" />}
        {kind !== "cash" && <Field label="Last 4 digits" value={last4} onText={setLast4} placeholder="1234" keyboardType="number-pad" maxLength={4} />}
        {isCard && <Field label="Limit" value={limit} onText={setLimit} placeholder="5000.00" keyboardType="decimal-pad" />}
        {isCard && <Field label="Payment due day" value={dueDay} onText={setDueDay} placeholder="e.g. 15" keyboardType="number-pad" maxLength={2} />}
        {isCard && <Field label="Statement day" value={statementDay} onText={setStatementDay} placeholder="e.g. 20" keyboardType="number-pad" maxLength={2} />}
        {isCard && <Field label="Interest rate (APR %)" value={apr} onText={setApr} placeholder="e.g. 24.99" keyboardType="decimal-pad" />}
      </Group>
      {!editing && (
        <Text style={[styles.note, { color: c.muted }]}>
          {isCard
            ? "What you owe on it today becomes its opening balance. Leave empty if nothing."
            : "What's in it today becomes its opening balance; it doesn't count as income."}
          {" Older entries will ask if they're already in it."}
        </Text>
      )}

      {isCard && (
        <>
          <SectionTitle>Paid off from</SectionTitle>
          <ChipWrap>
            <Chip label="Not set" on={!paidFrom} onPress={() => setPaidFrom("")} />
            {banks.map((b) => (
              <Chip
                key={b.id}
                label={b.name}
                on={paidFrom === b.id}
                onPress={() => setPaidFrom(b.id)}
                left={<Mark brand={b.brand} fallback={accountFallback(b)} size={20} />}
              />
            ))}
          </ChipWrap>
        </>
      )}

    </FormSheet>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 13, marginTop: 8, marginHorizontal: 4, lineHeight: 18 },
});
