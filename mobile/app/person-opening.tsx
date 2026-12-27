// What was already owed with a person before the app (POST /counterparties/{id}/opening).
// One per direction; the server says so when there is one already.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Calendar, Chip, ChipWrap, Group, Loading, SectionTitle } from "@/components/ui";
import { toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";

const DIRECTIONS = [
  ["owes_me", "They owe me"],
  ["i_owe", "I owe them"],
] as const;

export default function PersonOpening() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { book, error: loadError } = useBook();
  const [direction, setDirection] = useState<(typeof DIRECTIONS)[number][0] | null>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string | null>(null); // null = today
  const [memo, setMemo] = useState("");
  const { busy, error, setError, run } = useSubmit();
  if (!book) return <Loading error={loadError} />;
  const today = book.summary.as_of;

  const save = () =>
    run(async () => {
      const minor = toMinor(amount);
      if (!direction) return setError("Choose who owes whom.");
      if (!minor) return setError("Enter the amount, like 25.00.");
      await post(`/counterparties/${id}/opening`, { direction, amount_minor: minor, occurred_on: date ?? today, memo: memo.trim() });
      await refreshBook();
      router.back();
    });

  return (
    <FormSheet title="Already owed" onSave={save} busy={busy} error={error}>
      <ChipWrap>
        {DIRECTIONS.map(([value, label]) => (
          <Chip key={value} label={label} on={direction === value} onPress={() => setDirection(value)} />
        ))}
      </ChipWrap>
      <SectionTitle>Details</SectionTitle>
      <Group>
        <Field label="Amount" value={amount} onText={setAmount} placeholder="0.00" keyboardType="decimal-pad" />
        <Field label="Memo" value={memo} onText={setMemo} placeholder="Optional" />
      </Group>
      <SectionTitle>As of</SectionTitle>
      <Calendar value={date ?? today} max={today} onChange={setDate} />
      <Note>Use this for money owed before you started here. It moves no money in or out of your accounts.</Note>
    </FormSheet>
  );
}
