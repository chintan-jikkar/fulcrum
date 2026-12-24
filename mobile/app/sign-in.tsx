// The only screen a signed-out phone can see. Two ways in: email and password, or a one-time
// code by email (for people just invited, and forgotten passwords). No way to sign up.
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSubmit } from "@/components/Form";
import { Button, ErrorText, Group, LegalLinks } from "@/components/ui";
import { authProblem, sendCode, signInWithCode, signInWithPassword, useSession } from "@/lib/auth";
import type { Why } from "@/lib/session";
import { useColors } from "@/lib/theme";

const NOTICE: Record<NonNullable<Why>, string> = {
  signedOut: "You are signed out.",
  expired: "Your session ended. Sign in again. Saved card details were erased from this iPhone.",
  deleted: "Your account and data are deleted.",
};

const RESEND_MS = 60_000; // the provider sends one code a minute and ignores earlier requests

export default function SignInScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { why } = useSession();
  const [mode, setMode] = useState<"password" | "code">("password");
  const [sentTo, setSentTo] = useState<string | null>(null); // the address a code was asked for
  const [askedAt, setAskedAt] = useState(0); // when, or 0 once another may be asked for
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const { busy, error, setError, run: submit } = useSubmit();

  const address = email.trim();
  const sent = sentTo === address; // a code belongs to one address: editing the email hides its step
  useEffect(() => {
    if (!askedAt) return;
    const timer = setTimeout(() => setAskedAt(0), RESEND_MS);
    return () => clearTimeout(timer);
  }, [askedAt]);

  const run = async (work: () => Promise<void>) => {
    if (authProblem) return;
    await submit(async () => {
      if (!address.includes("@")) return setError("Enter your email address.");
      await work();
    });
  };

  const signIn = () =>
    run(async () => {
      if (mode === "password") {
        if (!password) return setError("Enter your password.");
        await signInWithPassword(address, password);
      } else {
        if (!code.trim()) return setError("Enter the code from the email.");
        await signInWithCode(address, code.trim());
      }
    });

  const ask = () =>
    run(async () => {
      await sendCode(address);
      if (!sent) setCode(""); // a code typed for another address is no use here
      setSentTo(address);
      setAskedAt(Date.now());
    });

  const swap = () => {
    setMode(mode === "password" ? "code" : "password");
    setSentTo(null);
    setPassword("");
    setCode("");
    setError(null);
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
        Parity
      </Text>
      <Text style={[styles.text, { color: c.muted }]}>Accounts are by invitation. Sign in with the email that was invited.</Text>
      {why && <Text style={[styles.text, { color: c.text }]}>{NOTICE[why]}</Text>}
      {authProblem && <ErrorText>{authProblem}</ErrorText>}

      <Group style={{ marginTop: 20 }}>
        {field("Email", {
          onChangeText: setEmail,
          keyboardType: "email-address",
          textContentType: "username",
          autoComplete: "email",
        })}
        {mode === "password" ? (
          <View key="password">
            {field("Password", {
              onChangeText: setPassword,
              secureTextEntry: true,
              textContentType: "password",
              autoComplete: "current-password",
              returnKeyType: "go",
              onSubmitEditing: signIn,
            })}
          </View>
        ) : sent ? (
          <View key="code">
            {field("Code from the email", {
              defaultValue: code,
              onChangeText: setCode,
              keyboardType: "number-pad",
              textContentType: "oneTimeCode",
              autoComplete: "one-time-code",
              maxLength: 10,
              autoFocus: true,
            })}
          </View>
        ) : null}
      </Group>

      {mode === "code" && sent && (
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: c.text }]}>
          If that address has an account, a code is on its way. You can ask again after a minute.
        </Text>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      {mode === "code" && !sent ? (
        <Button label="Email me a code" onPress={ask} filled disabled={busy || !!authProblem} />
      ) : (
        <Button label={busy ? "Signing in…" : "Sign in"} onPress={signIn} filled disabled={busy || !!authProblem} />
      )}
      {mode === "code" && sent && <Button label="Send a new code" onPress={ask} disabled={busy || askedAt > 0} />}
      <Button label={mode === "password" ? "Use an emailed code instead" : "Use a password instead"} onPress={swap} />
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
