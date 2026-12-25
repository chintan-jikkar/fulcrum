// Delete account (App Store 5.1.1(v)): say what goes, offer the export first, ask for DELETE.
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput } from "react-native";

import { Button, ErrorText, Group, SectionTitle } from "@/components/ui";
import { ApiError, post } from "@/lib/api";
import { APP_NAME } from "@/lib/appName";
import { session } from "@/lib/auth";
import { shareExport } from "@/lib/export";
import { useColors } from "@/lib/theme";

export default function DeleteAccountScreen() {
  const c = useColors();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      // The data is gone but the sign-in is not: move to the screen that finishes the job.
      if (e instanceof ApiError && e.code === "login_not_deleted") return session.gone();
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const remove = () =>
    run(async () => {
      await post("/me/delete", { confirm: "DELETE" });
      await session.end("deleted");
    });

  const text = [styles.text, { color: c.text }];
  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
    >
      <Text style={text}>
        This deletes your sign-in and everything you have recorded in {APP_NAME}: accounts and cards, every transaction, the people
        you lend to and borrow from, categories, budgets, jobs and shifts, recurring payments and your profile. Card details saved on this iPhone are erased too.
      </Text>
      <Text style={[text, { color: c.out, fontWeight: "700" }]}>It cannot be undone.</Text>
      <Text style={[styles.text, { color: c.muted }]}>The privacy policy says how long backups are kept.</Text>

      <SectionTitle>Export first</SectionTitle>
      <Button label="Export everything (JSON)" onPress={() => run(() => shareExport("json"))} disabled={busy} />
      <Button label="Export transactions (CSV)" onPress={() => run(() => shareExport("csv"))} disabled={busy} />

      <SectionTitle>Type DELETE to confirm</SectionTitle>
      <Group>
        <TextInput
          accessibilityLabel="Type DELETE to confirm"
          onChangeText={setTyped}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="DELETE"
          placeholderTextColor={c.muted}
          style={[styles.input, { color: c.text }]}
        />
      </Group>
      {error && <ErrorText>{error}</ErrorText>}
      <Button label={busy ? "Please wait…" : "Delete my account"} onPress={remove} filled color="#c0392b" disabled={busy || typed.trim() !== "DELETE"} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  text: { fontSize: 16, lineHeight: 22, marginBottom: 10, marginHorizontal: 4 },
  input: { minHeight: 48, fontSize: 17, paddingHorizontal: 14 },
});
