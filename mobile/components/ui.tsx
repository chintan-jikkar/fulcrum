// Small pieces every screen shares, so the app looks the same everywhere.
import DateTimePicker from "@react-native-community/datetimepicker";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";

import { type Account, type Brand, logoUrl } from "@/lib/api";
import { type Colors, useColors } from "@/lib/theme";

export type C = Colors & { dark: boolean };

// Letter tiles for names with no known brand. The same letter always gets the same colour,
// so "Harbor Checking" and "Harbor Savings" match.
const TILE = ["#5b67e0", "#0f9d8a", "#e0793a", "#c2477d", "#7a5ae0", "#2f8fd6", "#5f8f3e", "#b5852b"];
const tileColor = (s: string) => TILE[[...s].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TILE.length];

/**
 * A brand's logo, or a coloured letter tile. Until the logo arrives (or if there is none) the
 * tile shows the brand's colour and letter; once it loads, the tile turns neutral so a logo
 * drawn in the brand's own colour (Netflix's red N) doesn't vanish into it.
 */
export function Mark({ brand, fallback, size = 36 }: { brand?: Brand | null; fallback: string; size?: number }) {
  const c = useColors();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const showLogo = brand && loaded && !failed;
  return (
    <View
      style={[
        styles.mark,
        {
          width: size,
          height: size,
          borderRadius: size / 4,
          backgroundColor: showLogo ? (c.dark ? c.line : c.bg) : (brand?.color ?? tileColor(fallback)),
        },
      ]}
    >
      {!showLogo && (
        <Text style={{ fontSize: size * (fallback.length > 1 ? 0.34 : 0.44), fontWeight: "700", color: "#fff" }}>
          {brand?.mark ?? fallback}
        </Text>
      )}
      {brand && !failed && (
        <Image
          source={{ uri: logoUrl(brand, c.dark) }}
          style={[StyleSheet.absoluteFill, { opacity: loaded ? 1 : 0 }]}
          resizeMode="contain"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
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

/** "2026-12-20" ↔ a local Date at midnight. Local parts, so the day never shifts with the time zone. */
const toDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The iPhone's month calendar, on a card. Takes and gives "YYYY-MM-DD". */
export function Calendar({ value, onChange, min, max }: { value: string; onChange: (iso: string) => void; min?: string; max?: string }) {
  const c = useColors();
  return (
    <View style={{ backgroundColor: c.card, borderRadius: 14, marginTop: 8, paddingHorizontal: 8 }}>
      <DateTimePicker
        mode="date"
        display="inline"
        value={toDate(value)}
        minimumDate={min ? toDate(min) : undefined}
        maximumDate={max ? toDate(max) : undefined}
        accentColor={c.a}
        themeVariant={c.dark ? "dark" : "light"}
        onValueChange={(_, d) => onChange(toIso(d))}
      />
    </View>
  );
}
