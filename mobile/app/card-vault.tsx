// Saved card details for copy and paste, kept only on this iPhone (lib/vault.ts, D-071, D-073).
// While this screen is open, screenshots and recordings are blocked and the app switcher is blurred.
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import * as ScreenCapture from "expo-screen-capture";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Group, SectionTitle } from "@/components/ui";
import { APP_NAME } from "@/lib/appName";
import { useBook } from "@/lib/book";
import { digits, expiry, grouped, luhn } from "@/lib/card";
import { useColors } from "@/lib/theme";
import { type Card, hasPasscode, type Mask, readMask, removeCard, revealCard, saveCard } from "@/lib/vault";

const CLEAR_AFTER_MS = 60_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Starts afresh when a link swaps the id, so one card's number never shows under another's name. */
export default function CardVaultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Vault key={id} id={id} />;
}

function Vault({ id }: { id: string }) {
  const c = useColors();
  const account = useBook().book?.accounts.find((a) => a.id === id);

  const [ready, setReady] = useState<{ passcode: boolean; mask: Mask | null } | null>(null);
  const [card, setCard] = useState<Card | null>(null); // only while revealed
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const running = useRef(false); // set at once; `busy` only changes on the next redraw
  const [busy, setBusy] = useState(false);

  ScreenCapture.usePreventScreenCapture("vault");
  useEffect(() => {
    if (note) AccessibilityInfo.announceForAccessibility(note); // VoiceOver reads "copied", typos, errors
  }, [note]);

  const load = async () => {
    try {
      setReady({ passcode: await hasPasscode(), mask: await readMask(id) });
    } catch (e) {
      setNote(message(e));
    }
  };

  useEffect(() => {
    load();
    ScreenCapture.enableAppSwitcherProtectionAsync(1);
    // Leaving the app hides the card again.
    const sub = AppState.addEventListener("change", (s) => s === "background" && setCard(null));
    return () => {
      sub.remove();
      ScreenCapture.disableAppSwitcherProtectionAsync();
    };
  }, [id]);

  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setNote(message(e));
    }
    running.current = false;
    setBusy(false);
  };

  const save = () =>
    run(async () => {
      const n = digits(number);
      const exp = expiry(until);
      if (!luhn(n)) return setNote("That card number doesn't check out. Look for a typo.");
      if (!name.trim()) return setNote("Enter the name on the card.");
      if (!exp) return setNote("Expiry looks like 12/29.");
      await saveCard(id, { number: n, name: name.trim(), expiry: exp });
      setNumber("");
      setName("");
      setUntil("");
      await load();
    });

  const reveal = () =>
    run(async () => {
      const found = await revealCard(id, ready!.mask!);
      if (!found) return setNote("This card can't be read any more (Face ID or Touch ID changed). Remove it and add it again.");
      setCard(found);
    });

  // iOS itself removes the copy after 60 seconds, even if the app is closed, and only if nothing
  // else has been copied since. localOnly keeps it off your other Apple devices.
  const copy = (label: string, value: string) =>
    run(async () => {
      await Clipboard.setStringAsync(value, { ios: { localOnly: true, expiresAt: new Date(Date.now() + CLEAR_AFTER_MS) } });
      setNote(`${label} copied. It clears from the clipboard in 60 seconds.`);
    });

  const remove = () =>
    Alert.alert("Remove saved card?", "The details are erased from this iPhone. The account and its history stay.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () =>
          run(async () => {
            await removeCard(id);
            setCard(null);
            await load();
          }),
      },
    ]);

  const button = (label: string, onPress: () => void, filled?: boolean, color?: string) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.button, { backgroundColor: filled ? c.hero : c.card, opacity: pressed || busy ? 0.7 : 1 }]}
    >
      <Text style={{ color: filled ? "#fff" : (color ?? c.a), fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  const field = (label: string, value: string, set: (s: string) => void, props: React.ComponentProps<typeof TextInput>) => (
    <View style={styles.row}>
      <Text style={{ color: c.text, fontSize: 16 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={set}
        autoCorrect={false}
        spellCheck={false}
        placeholderTextColor={c.muted}
        style={[styles.input, { color: c.text }]}
        {...props}
      />
    </View>
  );

  const shown = (label: string, value: string, raw: string) => (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
        <Text style={{ color: c.muted, fontSize: 13 }}>{label}</Text>
        <Text style={{ color: c.text, fontSize: 18, fontVariant: ["tabular-nums"] }}>{value}</Text>
      </View>
      <Pressable
        onPress={() => copy(label, raw)}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`Copy ${label.toLowerCase()}`}
        style={[styles.copy, busy && { opacity: 0.7 }]}
      >
        <Text style={{ color: c.a, fontSize: 16, fontWeight: "600" }}>Copy</Text>
      </Pressable>
    </View>
  );

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" style={styles.copy}>
          <Text style={{ color: c.a, fontSize: 17 }}>Close</Text>
        </Pressable>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: "700", flex: 1, textAlign: "center" }} numberOfLines={1}>
          {account?.name ?? "Card"}
        </Text>
        <View style={{ width: 56 }} />
      </View>

      {!ready ? null : ready.mask ? (
        <>
          <SectionTitle>Saved card</SectionTitle>
          <Group>
            {card ? (
              <>
                {shown("Card number", grouped(card.number), card.number)}
                {shown("Name", card.name, card.name)}
                {shown("Expiry", card.expiry, card.expiry)}
              </>
            ) : (
              <View style={styles.row} accessible accessibilityLabel={`Card ending ${ready.mask.last4}`}>
                <Text style={{ color: c.text, fontSize: 18 }}>{`•••• •••• •••• ${ready.mask.last4}`}</Text>
              </View>
            )}
          </Group>
          {card ? button("Hide", () => setCard(null)) : button("Show card details", reveal, true)}
          {button("Remove saved card", remove, false, c.out)}
        </>
      ) : !ready.passcode ? (
        <Text style={[styles.note, { color: c.text }]}>
          This iPhone has no passcode, so a card can't be stored safely. Turn one on in Settings, then come back.
        </Text>
      ) : (
        <>
          <SectionTitle>Add card details</SectionTitle>
          <Group>
            {field("Card number", number, setNumber, { keyboardType: "number-pad", maxLength: 23, placeholder: "4242 4242 4242 4242" })}
            {field("Name on card", name, setName, { autoCapitalize: "words", placeholder: "Name" })}
            {field("Expiry", until, setUntil, { keyboardType: "numbers-and-punctuation", maxLength: 5, placeholder: "MM/YY" })}
          </Group>
          {button("Save on this iPhone", save, true)}
        </>
      )}

      {note && (
        <Text accessibilityLiveRegion="polite" style={[styles.note, { color: c.text }]}>
          {note}
        </Text>
      )}
      <Text style={[styles.note, { color: c.muted }]}>
        Kept only on this iPhone: never sent to {APP_NAME}'s server, backed up or synced. The security code is never asked for or stored.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  topBar: { flexDirection: "row", alignItems: "center" },
  // Wraps, so larger text moves the value under its label instead of squeezing it.
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 8, minHeight: 52 },
  input: { flex: 1, minWidth: 200, minHeight: 44, fontSize: 16, textAlign: "right" },
  copy: { minHeight: 44, minWidth: 56, justifyContent: "center" },
  button: { marginTop: 12, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  note: { fontSize: 14, lineHeight: 20, marginTop: 14, marginHorizontal: 4 },
});
