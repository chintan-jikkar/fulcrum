// "Saved $1,450.00 · Tip jar": shown for a few seconds after an entry is saved, so a slip of the
// finger is seen. A tap opens the entry, where it can be crossed out or fixed.
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBook } from "@/lib/book";
import { useColors } from "@/lib/theme";
import { legName } from "@/lib/txn";

const SHOWN_MS = 6000;
let show: (id: string) => void = () => {};

/** Call after the book is refreshed, with the id the server gave the new entry. */
export const saySaved = (id: string) => show(id);

/** Mounted once, above every screen (app/_layout.tsx). */
export function SavedBar() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { book } = useBook();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    show = setId;
    return () => {
      show = () => {};
    };
  }, []);

  const t = id ? book?.transactions.find((x) => x.id === id) : undefined;
  // Mine only, the account the money left first: "Joint → Family Card".
  const names = t?.legs
    .filter((l) => l.subtype !== "world" && l.subtype !== "opening")
    .sort((a, b) => a.amount.minor - b.amount.minor)
    .map(legName)
    .join(" → ");
  const text = t && `Saved ${t.amount.display} · ${names}`;
  useEffect(() => {
    if (!text) return;
    AccessibilityInfo.announceForAccessibility(text);
    const timer = setTimeout(() => setId(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [id, text]);

  if (!t) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens the entry"
      onPress={() => {
        setId(null);
        router.push({ pathname: "/txn/[id]", params: { id: t.id } });
      }}
      style={[styles.bar, { bottom: insets.bottom + 64, backgroundColor: c.text }]}
    >
      <Text numberOfLines={2} style={{ color: c.bg, fontSize: 15, fontWeight: "600", flex: 1 }}>{text}</Text>
      <Text style={{ color: c.bg, fontSize: 15, fontWeight: "700", textDecorationLine: "underline" }}>See it</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14 },
});
