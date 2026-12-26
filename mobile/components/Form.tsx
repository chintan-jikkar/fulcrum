// The frame every small editing sheet shares: Cancel and Save at the top, one error line,
// labelled text fields, and a guard so a second tap cannot send the same thing twice.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { ErrorText } from "@/components/ui";
import { useColors } from "@/lib/theme";

/** `run` does one piece of work at a time and keeps what went wrong, to show on the form. */
export function useSubmit() {
  const running = useRef(false); // set at once; a state value only changes on the next redraw
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    running.current = false;
    setBusy(false);
  };
  return { busy, error, setError, run };
}

/** A sheet with its own top bar. Leave `onSave` out when there is nothing to save. */
export function FormSheet({ title, onSave, saveLabel = "Save", onCancel = () => router.back(), busy, error, children }: { title: string; onSave?: () => void; saveLabel?: string; onCancel?: () => void; busy?: boolean; error?: string | null; children: React.ReactNode }) {
  const c = useColors();
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
      <View style={styles.topBar}>
        <Pressable accessibilityRole="button" onPress={onCancel} style={styles.barButton}>
          <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 17 }}>Cancel</Text>
        </Pressable>
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.4} style={[styles.title, { color: c.text }]}>{title}</Text>
        <View style={[styles.barButton, { alignItems: "flex-end" }]}>
          {onSave && (
            <Pressable accessibilityRole="button" accessibilityLabel={saveLabel} onPress={onSave} disabled={busy} style={styles.barButton}>
              {busy ? <ActivityIndicator /> : <Text maxFontSizeMultiplier={1.4} style={{ color: c.a, fontSize: 17, fontWeight: "700", textAlign: "right" }}>{saveLabel}</Text>}
            </Pressable>
          )}
        </View>
      </View>
      {/* at the top, where it is seen without scrolling past a long form */}
      {error && <ErrorText>{error}</ErrorText>}
      {children}
    </ScrollView>
  );
}

/** A label and a text box. Side by side, or the box drops below the label at large text sizes. */
export function Field({ label, value, onText, ...input }: { label: string; value: string; onText: (s: string) => void } & Partial<React.ComponentProps<typeof TextInput>>) {
  const c = useColors();
  return (
    <View style={styles.field}>
      <Text style={{ color: c.text, fontSize: 16, minWidth: 120 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        defaultValue={value}
        onChangeText={onText}
        placeholderTextColor={c.muted}
        style={[styles.input, { color: c.text }]}
        {...input}
      />
    </View>
  );
}

/** Small grey explanation under a group. */
export function Note({ children }: { children: React.ReactNode }) {
  const c = useColors();
  return <Text style={[styles.note, { color: c.muted }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 60 },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  barButton: { minWidth: 64, minHeight: 44, justifyContent: "center" },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "700" },
  field: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, paddingHorizontal: 14 },
  input: { flexGrow: 1, minWidth: 120, minHeight: 48, fontSize: 16, textAlign: "right" },
  note: { fontSize: 13, marginTop: 8, marginHorizontal: 4, lineHeight: 18 },
});
