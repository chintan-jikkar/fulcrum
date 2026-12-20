// Small pieces every screen shares, so the app looks the same everywhere.
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";

import { type Account, type Brand, logoUrl } from "@/lib/api";
import { type Colors, useColors } from "@/lib/theme";

export type C = Colors & { dark: boolean };

/** A brand's logo on its colour, or a letter tile when the API knows no brand. */
export function Mark({ brand, fallback, size = 36 }: { brand?: Brand | null; fallback: string; size?: number }) {
  const c = useColors();
  const [failed, setFailed] = useState(false);
  return (
    <View
      style={[
        styles.mark,
        { width: size, height: size, borderRadius: size / 4, backgroundColor: brand?.color ?? c.line },
      ]}
    >
      <Text style={{ fontSize: size * 0.42, fontWeight: "700", color: brand ? "#fff" : c.muted }}>
        {brand?.mark ?? fallback}
      </Text>
      {brand && !failed && (
        <Image source={{ uri: logoUrl(brand, c.dark) }} style={StyleSheet.absoluteFill} onError={() => setFailed(true)} />
      )}
    </View>
  );
}

export const accountFallback = (a: Account) => (a.subtype === "cash" ? "$" : a.name[0] ?? "?");

/** Uppercase grey heading above a group, iOS Settings style. */
export function SectionTitle({ children }: { children: string }) {
  const c = useColors();
  return <Text style={[styles.sectionTitle, { color: c.muted }]}>{children.toUpperCase()}</Text>;
}

/** A rounded white (or dark) card holding rows. */
export function Group({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const c = useColors();
  return <View style={[styles.group, { backgroundColor: c.card }, style]}>{children}</View>;
}

/** A tappable pill. `on` fills it with the accent colour. */
export function Chip({ label, on, onPress, left }: { label: string; on?: boolean; onPress: () => void; left?: React.ReactNode }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: on ? c.a : c.card, borderColor: on ? c.a : c.line, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      {left}
      <Text style={{ color: on ? "#fff" : c.text, fontSize: 15, fontWeight: on ? "600" : "500" }}>{label}</Text>
    </Pressable>
  );
}

/** A row of chips that scrolls sideways when it does not fit. */
export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {children}
    </ScrollView>
  );
}

/** Chips that wrap onto more lines instead of scrolling. */
export function ChipWrap({ children }: { children: React.ReactNode }) {
  return <View style={[styles.chipRow, { flexWrap: "wrap" }]}>{children}</View>;
}

export const styles = StyleSheet.create({
  mark: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
  sectionTitle: { fontSize: 13, fontWeight: "600", marginTop: 14, marginBottom: 6, marginLeft: 16 },
  group: { borderRadius: 16, overflow: "hidden" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
});
