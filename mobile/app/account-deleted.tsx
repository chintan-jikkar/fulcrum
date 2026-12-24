// Shown when the account's data is already deleted (the server answered 410, or deletion got
// only half way). The session is kept just long enough to remove the sign-in as well.
import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, ErrorText, LegalLinks } from "@/components/ui";
import { post } from "@/lib/api";
import { APP_NAME } from "@/lib/appName";
import { authOff, session, signOut } from "@/lib/auth";
import { useColors } from "@/lib/theme";

export default function AccountDeletedScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await post("/me/delete", { confirm: "DELETE" }); // safe to repeat
      await session.end("deleted");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={[styles.page, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>
        This account was deleted
      </Text>
      <Text style={[styles.text, { color: c.text }]}>
        {`Its data has been removed from ${APP_NAME}'s server, and saved card details have been erased from this iPhone. ${
          authOff ? "This development build has no sign-in, so there is nothing else to remove." : "Your sign-in may not be removed yet. Finish deleting it below."
        }`}
      </Text>
      {error && <ErrorText>{error}</ErrorText>}
      {!authOff && (
        <>
          <Button label={busy ? "Please wait…" : "Finish deleting"} onPress={finish} filled disabled={busy} />
          <Button label="Sign out" onPress={signOut} disabled={busy} />
        </>
      )}
      <LegalLinks />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 20, width: "100%", maxWidth: 480, alignSelf: "center" },
  title: { fontSize: 24, fontWeight: "700", textAlign: "center" },
  text: { fontSize: 16, lineHeight: 22, textAlign: "center", marginTop: 12 },
});
