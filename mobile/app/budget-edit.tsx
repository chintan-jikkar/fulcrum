// Add a budget, or change one's amount and rollover, or delete it.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, Switch, Text, View } from "react-native";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Button, Chip, ChipWrap, Group, Loading, SectionTitle, CategoryMark } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";

export default function BudgetEdit() {
  const { book, error } = useBook();
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!book) return <Loading error={error} />;
  return <Form key={id} book={book} id={id} />;
}

function Form({ book, id }: { book: Book; id?: string }) {
  const c = useColors();
  // Taken once, so the sheet does not change under you when the book reloads after a delete.
  const [editing] = useState(() => book.budgets.find((b) => b.id === id));
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState(plain(editing?.amount.display));
  const [rollover, setRollover] = useState(editing?.rollover ?? false);
  const { busy, error, setError, run } = useSubmit();
  // One budget per category, so the ones already budgeted are not offered.
  const free = pickable(book.categories, "expense").filter((k) => !book.budgets.some((b) => b.category_id === k.id));

  const done = async () => {
    await refreshBook();
    router.back();
  };

  const save = () =>
    run(async () => {
      const minor = toMinor(amount);
      if (!editing && !category) return setError("Choose a category.");
      if (!minor) return setError("Enter the monthly amount, like 250.00.");
      if (!editing) {
        await post("/budgets", { category_id: category, amount_minor: minor, rollover });
      } else {
        // Send only what changed.
        const body: { amount_minor?: number; rollover?: boolean } = {};
        if (amount !== plain(editing.amount.display)) body.amount_minor = minor;
        if (rollover !== editing.rollover) body.rollover = rollover;
        if (Object.keys(body).length) await post(`/budgets/${editing.id}`, body);
      }
      await done();
    });

  const remove = () =>
    Alert.alert(`Delete the ${editing!.category_name} budget?`, "Your transactions are not touched.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          run(async () => {
            await post(`/budgets/${editing!.id}/delete`);
            await done();
          }),
      },
    ]);

  return (
    <FormSheet title={editing ? "Edit budget" : "New budget"} onSave={save} busy={busy} error={error}>
      {editing ? (
        <Text style={{ color: c.text, fontSize: 20, fontWeight: "700", marginTop: 12, textAlign: "center" }}>{editing.category_name}</Text>
      ) : (
        <>
          <SectionTitle>Category</SectionTitle>
          <ChipWrap>
            {free.map((k) => (
              <Chip key={k.id} label={k.label} on={category === k.id} onPress={() => setCategory(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
            ))}
          </ChipWrap>
          {free.length === 0 && <Note>Every spending category already has a budget.</Note>}
        </>
      )}

      <SectionTitle>Each month</SectionTitle>
      <Group>
        <Field label="Amount" value={amount} onText={setAmount} placeholder="250.00" keyboardType="decimal-pad" />
        <View style={styles.switchRow}>
          <Text style={{ color: c.text, fontSize: 16, flex: 1, minWidth: 120 }}>Roll over</Text>
          <Switch accessibilityLabel="Roll over what is left or overspent into the next month" value={rollover} onValueChange={setRollover} />
        </View>
      </Group>
      <Note>With roll over on, what you don&apos;t spend is added to the next month, and overspending is taken from it.</Note>
      {editing && <Note>A new amount also applies to earlier months, so what has carried over changes with it.</Note>}
      {editing && <Button label="Delete budget" color={c.out} onPress={remove} disabled={busy} />}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  switchRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8, minHeight: 48 },
});
