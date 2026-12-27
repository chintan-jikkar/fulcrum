// Load a JSON backup into an empty account (D-105). The server checks the file and does the work.
import { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";

import { Button, ErrorText, Loading } from "@/components/ui";
import { postFile, type Schemas } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { pickFile } from "@/lib/pickFile";
import { useColors } from "@/lib/theme";

const MAX_BYTES = 20 * 1024 * 1024; // the API's limit
const TIMEOUT_MS = 120_000; // a large book takes a while to check and write

// What the user calls each table. Postings are left out: they are the two sides of a transaction.
const NAMES: Record<string, string> = {
  accounts: "Accounts",
  transactions: "Transactions",
  counterparties: "People",
  categories: "Categories",
  budgets: "Budgets",
  recurring_rules: "Recurring payments",
  wage_profiles: "Jobs",
  shift_logs: "Shifts",
  paydays: "Paydays",
};

export default function RestoreScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Schemas["Restored"] | null>(null);

  if (!book) return <Loading error={loadError} />;
  const hasData = book.accounts.length > 0 || book.people.length > 0;

  const load = async (bytes: Uint8Array<ArrayBuffer>, digest: string) => {
    try {
      setDone(await postFile<Schemas["Restored"]>("/me/restore", bytes, digest, TIMEOUT_MS));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    await refreshBook(); // also after a failure: with no answer, it may have worked
    setBusy(false);
  };

  const choose = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const file = await pickFile(["application/json"], MAX_BYTES, "The file is over 20 MB.");
      if (!file) return setBusy(false);
      Alert.alert(
        "Load this backup?",
        "Everything in it is added to this account.",
        [
          { text: "Cancel", style: "cancel", onPress: () => setBusy(false) },
          { text: "Load", onPress: () => load(file.bytes, file.digest) },
        ],
        { cancelable: false },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const text = [styles.text, { color: c.text }];
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
      <Text style={text}>Choose a full backup (the JSON file) to fill this account with what is in it.</Text>
      <Text style={text}>
        It only works while the account is empty, and replaces nothing. It is all or nothing: if anything in the file is wrong, nothing is loaded.
      </Text>
      <Text style={text}>Saved card numbers and unfinished statement imports are not included.</Text>
      {done ? (
        <>
          <Text style={[text, { fontWeight: "700" }]}>Backup loaded.</Text>
          {Object.entries(NAMES)
            .filter(([table]) => done.counts[table] > 0)
            .map(([table, name]) => (
              <Text key={table} style={text}>{`${name}: ${done.counts[table]}`}</Text>
            ))}
          <Text style={[text, { fontWeight: "700" }]}>{`Net worth: ${done.net_worth.display}`}</Text>
        </>
      ) : (
        <>
          {hasData && (
            <Text style={[styles.text, { color: c.warn }]}>This account already has accounts or people, so a backup cannot be loaded into it.</Text>
          )}
          <Button label={busy ? "Please wait…" : "Choose a backup file"} onPress={choose} filled disabled={busy || hasData} />
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  text: { fontSize: 16, lineHeight: 22, marginBottom: 10, marginHorizontal: 4 },
});
