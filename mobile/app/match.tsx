// "Match my bank" (D-112): type what the account says now; the server records the difference as a
// correction. No maths here.
import { router, useLocalSearchParams } from "expo-router";
import { useRef } from "react";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Group, Loading, SectionTitle } from "@/components/ui";
import { toSignedMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";

export default function MatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { book, error: loadError } = useBook();
  const text = useRef(""); // read at Save, so a tap right after typing never sends an older amount
  const { busy, error, setError, run } = useSubmit();
  const account = book?.accounts.find((a) => a.id === id);
  if (!book) return <Loading error={loadError} />;
  if (!account) return null;

  const question =
    account.subtype === "credit_card"
      ? "What do you owe on it now?"
      : account.subtype === "cash"
        ? "How much cash do you have now?"
        : "What does your bank say now?";

  const save = () =>
    run(async () => {
      const minor = toSignedMinor(text.current);
      if (minor === null) return setError("Enter an amount like 1500.00, or -20.00 if below zero.");
      await post(`/accounts/${id}/balance`, { balance_minor: minor });
      await refreshBook();
      router.back();
    });

  return (
    <FormSheet title={account.name} onSave={save} busy={busy} error={error}>
      <SectionTitle>{question}</SectionTitle>
      <Group>
        {/* this keyboard has a minus sign, for overdrawn or a card in credit */}
        <Field label="Amount" value="" onText={(t) => { text.current = t; }} placeholder="0.00" keyboardType="numbers-and-punctuation" autoFocus />
      </Group>
      <Note>Fulcrum records the difference as a correction. It doesn't count as spending or income.</Note>
    </FormSheet>
  );
}
