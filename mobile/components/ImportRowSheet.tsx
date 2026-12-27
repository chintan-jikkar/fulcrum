// Correct one row of an imported statement before it is added.
import { useState } from "react";
import { Modal } from "react-native";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Calendar, CategoryMark, Chip, ChipWrap, Group, SectionTitle } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { type Book, pickable } from "@/lib/book";
import { allowedTemplates, categoryKind, fitTemplate, type ImportRow, needsPerson, otherSubtypes, type RowEdit, rowChanges } from "@/lib/importRow";
import { templateLabel } from "@/lib/txn";

export default function ImportRowSheet({ row, accountId, book, onClose, onSave }: {
  row: ImportRow;
  accountId: string;
  book: Book;
  onClose: () => void;
  onSave: (changes: RowEdit) => Promise<void>;
}) {
  const card = book.accounts.find((a) => a.id === accountId)?.subtype === "credit_card";
  const [moneyIn, setMoneyIn] = useState(row.amount.minor > 0);
  const [template, setTemplate] = useState(row.template);
  const [amount, setAmount] = useState(plain(row.amount.display));
  const [date, setDate] = useState(row.occurred_on);
  const [category, setCategory] = useState(row.category_id ?? "");
  const [other, setOther] = useState(row.other_account_id ?? "");
  const [person, setPerson] = useState(row.counterparty_id ?? "");
  const { busy, error, setError, run } = useSubmit();

  const kind = categoryKind(template);
  const categories = kind ? pickable(book.categories, kind) : [];
  const subtypes = otherSubtypes(template, card);
  const others = book.accounts.filter((a) => a.is_active && a.id !== accountId && subtypes.includes(a.subtype));

  const direction = (into: boolean) => {
    setMoneyIn(into);
    setTemplate(fitTemplate(template, card, into));
  };

  const save = () =>
    run(async () => {
      const minor = toMinor(amount);
      if (!minor) return setError("Enter the amount, like 25.00.");
      // A choice left over from another type (an income category on a spend) is not sent.
      const changes = rowChanges(row, {
        template,
        occurred_on: date,
        amount_minor: moneyIn ? minor : -minor,
        category: categories.some((k) => k.id === category) ? category : "",
        other: others.some((a) => a.id === other) ? other : "",
        person,
      });
      if (Object.keys(changes).length) await onSave(changes);
      onClose();
    });

  return (
    <Modal presentationStyle="pageSheet" animationType="slide" onRequestClose={onClose}>
      <FormSheet title="Correct row" onSave={save} onCancel={onClose} busy={busy} error={error}>
        <Note>{row.description}</Note>
        <SectionTitle>Direction</SectionTitle>
        <ChipWrap>
          <Chip label="Money out" on={!moneyIn} onPress={() => direction(false)} />
          <Chip label={card ? "Credit to the card" : "Money in"} on={moneyIn} onPress={() => direction(true)} />
        </ChipWrap>
        <SectionTitle>Type</SectionTitle>
        <ChipWrap>
          {allowedTemplates(card, moneyIn).map((t) => (
            <Chip key={t} label={templateLabel(t)} on={template === t} onPress={() => setTemplate(t)} />
          ))}
        </ChipWrap>
        <SectionTitle>Amount</SectionTitle>
        <Group>
          <Field label="Amount" value={amount} onText={setAmount} placeholder="0.00" keyboardType="decimal-pad" />
        </Group>
        {kind && (
          <>
            <SectionTitle>Category</SectionTitle>
            <ChipWrap>
              {categories.map((k) => (
                <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
              ))}
            </ChipWrap>
          </>
        )}
        {subtypes.length > 0 && (
          <>
            <SectionTitle>Other account</SectionTitle>
            <ChipWrap>
              {others.map((a) => (
                <Chip key={a.id} label={a.last4 ? `${a.name} ••${a.last4}` : a.name} on={other === a.id} onPress={() => setOther(a.id)} />
              ))}
            </ChipWrap>
            {others.length === 0 && <Note>No matching accounts yet.</Note>}
          </>
        )}
        {needsPerson(template) && (
          <>
            <SectionTitle>Person</SectionTitle>
            <ChipWrap>
              {book.people.map((p) => (
                <Chip key={p.id} label={p.name} on={person === p.id} onPress={() => setPerson(p.id)} />
              ))}
            </ChipWrap>
            {book.people.length === 0 && <Note>Add the person in Friends first.</Note>}
          </>
        )}
        <SectionTitle>Date</SectionTitle>
        <Calendar value={date} onChange={setDate} />
      </FormSheet>
    </Modal>
  );
}
