// How to have a Wallet tap open the add sheet filled in (D-109). iOS lets only the user make a
// Shortcuts automation, so this screen explains it and hands over the link.
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";
import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";

import { Button, SectionTitle } from "@/components/ui";
import { APP_NAME } from "@/lib/appName";
import { useColors } from "@/lib/theme";

const LINK = `${Linking.createURL("add")}?tap=`;

const STEPS = [
  "Open Apple's Shortcuts app, then Automation, then +.",
  "Choose Wallet (called Transaction on some iPhones). Pick your cards, choose Run Immediately, then Next.",
  "Make a new blank automation and add a Text action. Put three lines in it, each from Shortcut Input: Merchant, then Amount, then Card. Tap an inserted Shortcut Input to change which of these it gives.",
  "Add a URL Encode action. It should encode that Text.",
  "Add an Open URLs action. Paste the link below into it, then insert URL Encoded Text straight after the = sign, with no space.",
  "Tap Done. Try it with your next small purchase.",
];

export default function WalletSetupScreen() {
  const c = useColors();
  const [copied, setCopied] = useState(false);
  const text = [styles.text, { color: c.text }];
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
      <Text style={text}>
        When you pay with your iPhone, Shortcuts can open {APP_NAME} with the shop, amount and card filled in. You check it and save it. {APP_NAME} never sees your Wallet, and nothing is saved by itself.
      </Text>
      <SectionTitle>Set it up once</SectionTitle>
      {STEPS.map((step, i) => (
        <Text key={step} style={text}>{`${i + 1}. ${step}`}</Text>
      ))}
      <Text selectable style={[styles.link, { color: c.text, backgroundColor: c.card }]}>{LINK}</Text>
      <Button
        label={copied ? "Copied" : "Copy link"}
        filled
        onPress={async () => setCopied(await Clipboard.setStringAsync(LINK))}
      />
      <SectionTitle>Good to know</SectionTitle>
      <Text style={text}>Your iPhone must be unlocked for the app to open.</Text>
      <Text style={text}>Some taps may be missed, arrive without a shop or amount, or be for a payment that was declined. Importing your statement catches what was missed.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  text: { fontSize: 16, lineHeight: 22, marginBottom: 10, marginHorizontal: 4 },
  link: { fontSize: 15, padding: 14, borderRadius: 12, marginTop: 4, marginBottom: 10, overflow: "hidden" },
});
