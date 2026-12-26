// Small pieces every screen shares, so the app looks the same everywhere.
import DateTimePicker from "@react-native-community/datetimepicker";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView, StyleSheet, Text, type TextStyle, useWindowDimensions, View, type ViewStyle } from "react-native";

import { type Account, type Brand, logoUrl } from "@/lib/api";
import { authOff, signOut } from "@/lib/auth";
import { linkUrl } from "@/lib/authConfig";
import { refreshBook } from "@/lib/book";
import { FALLBACK_ICON, ICONS, onColor } from "@/lib/looks";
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
        <Text allowFontScaling={false} style={{ fontSize: size * (fallback.length > 1 ? 0.34 : 0.44), fontWeight: "700", color: "#fff" }}>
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

/** A category's icon on its colour. Nothing at all when it has neither. Always shown beside the
 *  name, so colour is never the only signal and VoiceOver skips it. */
export function CategoryMark({ icon, color, size = 30 }: { icon?: string | null; color?: string | null; size?: number }) {
  const c = useColors();
  if (!icon && !color) return null;
  return (
    <View
      accessibilityElementsHidden
      style={[styles.mark, { width: size, height: size, borderRadius: size / 4, backgroundColor: color ?? c.bg }]}
    >
      <SymbolView name={(icon && ICONS[icon]) || FALLBACK_ICON} size={size * 0.55} tintColor={color ? onColor(color) : c.a} />
    </View>
  );
}

/** Uppercase grey heading above a group, iOS Settings style. */
export function SectionTitle({ children }: { children: string }) {
  const c = useColors();
  return <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.muted }]}>{children.toUpperCase()}</Text>;
}

/** A rounded white (or dark) card holding rows. */
export function Group({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const c = useColors();
  return <View style={[styles.group, { backgroundColor: c.card }, style]}>{children}</View>;
}

/** One line in a Group: label, detail on the right, chevron. The detail wraps below when it is long. */
export function Row({
  label,
  detail,
  onPress,
  left,
  icon,
  first,
  tint,
  right,
}: {
  label: string;
  detail?: string;
  onPress?: () => void;
  left?: React.ReactNode;
  icon?: SymbolViewProps["name"];
  first?: boolean;
  tint?: string;
  right?: React.ReactNode; // a control on the right, such as a switch
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      disabled={!onPress}
      accessible={!right} // let VoiceOver reach the control itself
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : c.card },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      {icon && (
        <View style={[styles.icon, { backgroundColor: c.hero }]}>
          <SymbolView name={icon} tintColor="#fff" size={16} />
        </View>
      )}
      {left}
      <Text style={{ color: tint ?? c.text, fontSize: 16, flex: 1, minWidth: 90 }} numberOfLines={2}>
        {label}
      </Text>
      {detail ? (
        <Text style={{ color: c.muted, fontSize: 15, maxWidth: "100%", marginLeft: "auto" }} numberOfLines={2}>
          {detail}
        </Text>
      ) : null}
      {right}
      {onPress && !tint && <SymbolView name="chevron.right" size={13} tintColor={c.muted} />}
    </Pressable>
  );
}

/** A tappable pill. `on` fills it with the accent colour. */
export function Chip({ label, on, onPress, left }: { label: string; on?: boolean; onPress: () => void; left?: React.ReactNode }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      accessibilityState={{ selected: !!on }}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: on ? c.hero : c.card, borderColor: on ? c.hero : c.line, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      {left}
      <Text style={{ color: on ? "#fff" : c.text, fontSize: 15, fontWeight: on ? "600" : "500", flexShrink: 1 }}>{label}</Text>
    </Pressable>
  );
}

/** What a screen shows before there is any data: a spinner, or what went wrong and a way to retry. */
export function Loading({ error }: { error: string | null }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: c.bg }}>
      {error ? (
        <>
          <ErrorText>{`Can't load your accounts.\n${error}`}</ErrorText>
          <Pressable onPress={refreshBook} accessibilityRole="button" style={{ marginTop: 8, padding: 12 }}>
            <Text style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Try again</Text>
          </Pressable>
          {/* A way out when nothing loads, such as a sign-in the server refuses. */}
          {!authOff && (
            <Pressable onPress={confirmSignOut} accessibilityRole="button" style={{ padding: 12 }}>
              <Text style={{ color: c.a, fontSize: 17 }}>Sign out</Text>
            </Pressable>
          )}
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Loading" />
      )}
    </View>
  );
}

export function confirmSignOut() {
  Alert.alert("Sign out?", "Saved card details are erased from this iPhone and reminders are turned off.", [
    { text: "Cancel", style: "cancel" },
    { text: "Sign out", style: "destructive", onPress: () => signOut() },
  ]);
}

/** A full-width button. `filled` for the main action; `color` for a quieter one. */
export function Button({ label, onPress, filled, color, disabled }: { label: string; onPress: () => void; filled?: boolean; color?: string; disabled?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.button, { backgroundColor: filled ? (color ?? c.hero) : c.card, opacity: disabled ? 0.5 : pressed ? 0.7 : 1 }]}
    >
      <Text style={{ color: filled ? "#fff" : (color ?? c.a), fontSize: 16, fontWeight: "600", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
}

const LINKS = [
  { label: "Privacy policy", url: linkUrl(process.env.EXPO_PUBLIC_PRIVACY_URL) },
  { label: "Support", url: linkUrl(process.env.EXPO_PUBLIC_SUPPORT_URL, true) },
];

/** Privacy and support. A build without an address says so instead of showing a dead link. */
export function LegalLinks() {
  const c = useColors();
  return (
    <View style={{ marginTop: 14 }}>
      {LINKS.map(({ label, url }) =>
        url ? (
          <Pressable
            key={label}
            accessibilityRole="link"
            onPress={() => Linking.openURL(url).catch(() => Alert.alert("Couldn't open the page", url))}
            style={styles.link}
          >
            <Text style={{ color: c.a, fontSize: 16 }}>{label}</Text>
          </Pressable>
        ) : (
          <Text key={label} style={{ color: c.warn, fontSize: 14, textAlign: "center", paddingVertical: 8 }}>
            {`${label}: no address in this build.`}
          </Text>
        ),
      )}
    </View>
  );
}

/** A red message that VoiceOver also reads out when it appears. */
export function ErrorText({ children, style }: { children: string; style?: TextStyle }) {
  const c = useColors();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(children);
  }, [children]);
  return <Text style={[{ color: c.out, textAlign: "center", fontSize: 15, marginTop: 14 }, style]}>{children}</Text>;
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
    maxWidth: "100%", // a long name wraps inside its pill at large text sizes
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    minHeight: 44,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13, minHeight: 44 },
  icon: { width: 28, height: 28, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  chipRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  button: { marginTop: 12, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, paddingVertical: 10 },
  link: { minHeight: 44, alignItems: "center", justifyContent: "center" },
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
  const { fontScale } = useWindowDimensions();
  return (
    <View style={{ backgroundColor: c.card, borderRadius: 14, marginTop: 8, paddingHorizontal: 8 }}>
      {/* At large text sizes iOS draws the month wider than the card and ignores a set width. */}
      <View style={fontScale > 1.3 && { transform: [{ scale: 0.87 }], transformOrigin: "top left" }}>
      <DateTimePicker
        key={fontScale} // iOS keeps the old layout when the text size changes; a new key draws it again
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
    </View>
  );
}
