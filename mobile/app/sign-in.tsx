// The only screen a signed-out phone can see. Two ways in, both a one-time code: texted to the
// invited phone number, or emailed (for a lost or changed number). No password, no way to sign up.
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, ErrorText, Group, LegalLinks } from "@/components/ui";
import { APP_NAME } from "@/lib/appName";
import { authProblem, sendCode, signInWithCode, useSession } from "@/lib/auth";
import { toE164 } from "@/lib/phone";
import type { To, Why } from "@/lib/session";
import { useColors } from "@/lib/theme";

const NOTICE: Record<NonNullable<Why>, string> = {
  signedOut: "You are signed out.",
  expired: "Your session ended. Sign in again. Saved card details were erased from this iPhone.",
  deleted: "Your account and data are deleted.",
};

export default function SignInScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { why } = useSession();
  const [byPhone, setByPhone] = useState(true);
  const [sentTo, setSentTo] = useState<To | null>(null); // where the code went; it is checked against this
  const [wait, setWait] = useState(false); // the provider limits how soon another code can go
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(false), 60_000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (work: () => Promise<void>) => {
    if (busy || authProblem) return;
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const typed = (): To => {
    if (byPhone) return { phone: toE164(phone) };
    const address = email.trim();
    if (!address.includes("@")) throw new Error("Enter your email address.");
    return { email: address };
  };

  const ask = () =>
    run(async () => {
      const to = sentTo ?? typed();
      await sendCode(to);
      setSentTo(to);
      setWait(true);
    });

  const signIn = () =>
    run(async () => {
      if (!sentTo) return;
      if (!code.trim()) return setError(byPhone ? "Enter the code from the text." : "Enter the code from the email.");
      await signInWithCode(sentTo, code.trim());
    });

  const startOver = () => {
    setSentTo(null);
    setWait(false);
    setCode("");
    setError(null);
  };
  const swap = () => {
    setByPhone(!byPhone);
    startOver();
  };

  const field = (label: string, props: React.ComponentProps<typeof TextInput>) => (
    <View style={styles.row}>
      <Text style={{ color: c.muted, fontSize: 13 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={c.muted}
        style={[styles.input, { color: c.text }]}
        {...props}
      />
    </View>
  );

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={[styles.page, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>
        {APP_NAME}
      </Text>
      <Text style={[styles.text, { color: c.muted }]}>
        Accounts are by invitation. Sign in with the {byPhone ? "number" : "email"} that was invited.
      </Text>
      {why && <Text style={[styles.text, { color: c.text }]}>{NOTICE[why]}</Text>}
      {authProblem && <ErrorText>{authProblem}</ErrorText>}

      <Group style={{ marginTop: 20 }}>
        <View key={byPhone ? "phone" : "email"}>
          {byPhone
            ? field("Phone number", {
                value: phone,
                onChangeText: setPhone,
                editable: !sentTo,
                keyboardType: "phone-pad",
                textContentType: "telephoneNumber",
                autoComplete: "tel",
              })
            : field("Email", {
                value: email,
                onChangeText: setEmail,
                editable: !sentTo,
                keyboardType: "email-address",
                textContentType: "username",
                autoComplete: "email",
              })}
        </View>
        {sentTo && (
          <View key="code">
            {field("Six-digit code", {
              value: code,
              onChangeText: setCode,
              keyboardType: "number-pad",
              textContentType: "oneTimeCode",
              autoComplete: "one-time-code",
              maxLength: 10,
              autoFocus: true,
            })}
          </View>
        )}
      </Group>

      {sentTo && (
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: c.text }]}>
          If that {byPhone ? "number" : "address"} has an account, a code is on its way. You can ask again after a minute.
        </Text>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      {sentTo ? (
        <>
          <Button label={busy ? "Please wait…" : "Sign in"} onPress={signIn} filled disabled={busy || !!authProblem} />
          <Button label="Send a new code" onPress={ask} disabled={busy || wait} />
          <Button label={byPhone ? "Change number" : "Change email"} onPress={startOver} disabled={busy} />
        </>
      ) : (
        <Button label={byPhone ? "Text me a code" : "Email me a code"} onPress={ask} filled disabled={busy || !!authProblem} />
      )}
      <Button label={byPhone ? "Use my email instead" : "Use my phone instead"} onPress={swap} disabled={busy} />
      <LegalLinks />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 20, width: "100%", maxWidth: 480, alignSelf: "center" },
  title: { fontSize: 34, fontWeight: "800", textAlign: "center" },
  text: { fontSize: 15, lineHeight: 21, textAlign: "center", marginTop: 10 },
  row: { paddingHorizontal: 14, paddingTop: 8 },
  input: { minHeight: 44, fontSize: 17 },
});
