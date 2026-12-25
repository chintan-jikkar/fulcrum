// "Did your pay arrive?" The estimated net is filled in and can be corrected. Only saving this
// writes anything: one income for the amount that actually arrived.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";

import { AlreadyCounted, useAlreadyCounted } from "@/components/AlreadyCounted";
import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Button, Calendar, Chip, ChipWrap, Group, Loading, SectionTitle } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { type Period, post } from "@/lib/api";
import { type Book, refreshBook, useBook } from "@/lib/book";
import { periodDates, periodStatus } from "@/lib/pay";
import { useColors } from "@/lib/theme";

export default function PaydayConfirm() {
  const c = useColors();
  const { book, error } = useBook();
  const { job, start } = useLocalSearchParams<{ job: string; start: string }>();
  if (!book) return <Loading error={error} />;
  // A link can swap the parameters of a sheet that is already open: start afresh for each payday.
  return <Found key={`${job} ${start}`} book={book} job={job} start={start} muted={c.muted} />;
}

function Found({ book, job, start, muted }: { book: Book; job: string; start: string; muted: string }) {
  // Taken once: saving reloads the book, and the sheet must not change while it closes.
  const [period] = useState(() => book.paydays.find((p) => p.profile_id === job && p.period_start === start));
  if (!period || period.status === "confirmed" || period.status === "open") {
    return (
      <FormSheet title="Payday">
        <Text style={{ color: muted, textAlign: "center", marginTop: 24, fontSize: 16 }}>
          {period?.status === "confirmed" ? "This pay is already confirmed." : "There is nothing to confirm for this period yet."}
        </Text>
      </FormSheet>
    );
  }
  return <Form book={book} period={period} />;
}

function Form({ book, period: p }: { book: Book; period: Period }) {
  const c = useColors();
  const today = book.summary.as_of;
  const accounts = book.accounts.filter((a) => a.is_active && (a.subtype === "cash" || a.subtype === "bank"));
  const usual = book.jobs.find((j) => j.id === p.profile_id)?.default_destination_account_id;
  const [amount, setAmount] = useState(plain(p.net.display));
  const [day, setDay] = useState(p.payday_on < today ? p.payday_on : today);
  const [account, setAccount] = useState(accounts.find((a) => a.id === usual)?.id ?? "");
  const { busy, error, setError, run } = useSubmit();
  const counted = useAlreadyCounted(book.accounts, [{ day, ids: [account] }]);

  const save = () =>
    run(async () => {
      const minor = toMinor(amount);
      if (!minor) return setError("Enter the amount that arrived, like 512.40.");
      if (!account) return setError("Choose the account it went into.");
      if (counted.missing) return setError(`${counted.missing}.`);
      await post(`/wage/profiles/${p.profile_id}/paydays/confirm`, { period_start: p.period_start, amount_minor: minor, occurred_on: day, account_id: account, ...(counted.yes && { already_counted: true }) });
      counted.keep();
      await refreshBook();
      router.back();
    });

  return (
    <FormSheet title="Confirm pay" busy={busy} error={error}>
      <Text style={[styles.name, { color: c.text }]}>{p.profile_name}</Text>
      <Text style={[styles.line, { color: c.muted }]}>{`${periodDates(p, today)} · ${p.hours} hours`}</Text>
      <Text style={[styles.line, { color: c.muted }]}>{periodStatus(p, today)}</Text>
      <Text style={[styles.line, { color: c.text }]}>{`Estimate: ${p.gross.display} before withholding, ${p.net.display} after.`}</Text>
      <Note>This is an estimate from your shifts, not a pay stub. Nothing is recorded until you confirm. Change the amount to what really arrived.</Note>

      <SectionTitle>Amount that arrived</SectionTitle>
      <Group>
        <Field label="Amount" value={amount} onText={setAmount} keyboardType="decimal-pad" />
      </Group>
      <SectionTitle>Into</SectionTitle>
      <ChipWrap>
        {accounts.map((a) => (
          <Chip key={a.id} label={a.name} on={account === a.id} onPress={() => setAccount(a.id)} />
        ))}
      </ChipWrap>
      <SectionTitle>Day it arrived</SectionTitle>
      <Calendar value={day} onChange={setDay} max={today} />
      <AlreadyCounted counted={counted} />
      <Button label={busy ? "Saving…" : "Confirm and record this pay"} filled onPress={save} disabled={busy} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 20, fontWeight: "700", textAlign: "center", marginTop: 12 },
  line: { fontSize: 15, textAlign: "center", marginTop: 4 },
});
