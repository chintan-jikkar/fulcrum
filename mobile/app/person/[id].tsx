// One person: where you stand, quick actions, and every lend, repayment and borrow with the
// running balance after each. All figures come from GET /counterparties/{id}/ledger.
import { router, Stack, useLocalSearchParams } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from "react-native";

import { useSubmit } from "@/components/Form";
import { Button, ErrorText, Group, SectionTitle } from "@/components/ui";
import { type FriendLedger, get, post } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { oweText } from "@/lib/oweText";
import { openAdd } from "@/lib/preset";
import { useColors } from "@/lib/theme";
import { dayLabel, METHOD_LABEL, templateIcon, templateLabel } from "@/lib/txn";
import { dateText, thenStanding } from "@/lib/words";

const ACTIONS: { template: string; label: string; icon: string }[] = [
  { template: "lend", label: "Lend", icon: "arrow.up.right" },
  { template: "friend_repay", label: "They repaid", icon: "arrow.down.left.circle" },
  { template: "borrow", label: "Borrow", icon: "hand.raised" },
  { template: "repay_friend", label: "Repay", icon: "arrow.up.right.circle" },
];

/** Starts afresh when a link swaps the id, so one person's history never shows under another's. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Person key={id} id={id} />;
}

function Person({ id }: { id: string }) {
  const c = useColors();
  const { book } = useBook();
  const [ledger, setLedger] = useState<FriendLedger | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLedger(await get<FriendLedger>(`/counterparties/${id}/ledger`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);

  // Reload whenever the shared book changes (a transaction was saved or voided).
  useEffect(() => {
    load();
  }, [load, book]);

  const name = ledger?.name ?? book?.people.find((p) => p.id === id)?.name ?? "";
  const minor = ledger?.position.minor ?? 0;
  const bare = ledger?.position.display.replace(/^-/, "") ?? ""; // the words carry the sign
  const contact = book?.people.find((p) => p.id === id)?.contact ?? null;

  // Rename, contact and removal. The system's own prompts, so a change cannot be sent twice.
  const { busy, error: saveError, run } = useSubmit();
  const change = (path: string, body?: object) =>
    run(async () => {
      await post(path, body);
      await refreshBook(); // the name is shown on other screens too
    });
  const rename = () =>
    Alert.prompt("Rename", undefined, (text) => text?.trim() && text.trim() !== name && change(`/counterparties/${id}`, { name: text.trim() }), "plain-text", name);
  const editContact = () =>
    Alert.prompt(
      "Contact",
      "A phone number or email. Leave empty to remove it.",
      // null removes the contact; only the field being changed is sent.
      (text) => (text?.trim() || null) !== contact && change(`/counterparties/${id}`, { contact: text?.trim() || null }),
      "plain-text",
      contact ?? "",
    );
  const erase = () =>
    Alert.alert(
      `Remove ${name}'s name and contact?`,
      "They are listed as a removed person. The history stays: every loan, repayment and amount is kept. Notes you typed on transactions are not changed. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => change(`/counterparties/${id}/erase`) },
      ],
    );
  const detail = (label: string, value: string, onPress: () => void, first?: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityHint="Change"
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [styles.row, { minHeight: 48, backgroundColor: pressed ? c.line : c.card }, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
    >
      <Text style={{ color: c.text, fontSize: 16 }}>{label}</Text>
      <Text style={{ color: c.muted, fontSize: 15, marginLeft: "auto", flexShrink: 1 }}>{value}</Text>
    </Pressable>
  );

  return (
    <>
      <Stack.Screen options={{ title: name }} />
      <ScrollView
        style={{ backgroundColor: c.bg }}
        contentContainerStyle={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => { refreshBook(); load(); }} />}
      >
        {!ledger ? (
          error ? <Text style={{ color: c.out, textAlign: "center", marginTop: 40 }}>{error}</Text> : <ActivityIndicator style={{ marginTop: 40 }} />
        ) : (
          <>
            <View style={[styles.hero, { backgroundColor: c.card }]}>
              <Text style={[styles.standing, { color: minor > 0 ? c.in : minor < 0 ? c.out : c.muted }]}>
                {minor === 0
                  ? "Settled up"
                  : minor > 0
                    ? `${name} owes you ${bare}`
                    : `You owe ${name} ${bare}`}
              </Text>
            </View>

            <View style={styles.actions}>
              {ACTIONS.map((a) => (
                <Pressable
                  accessibilityRole="button"
                  key={a.template}
                  onPress={() => openAdd({ template: a.template, person: id })}
                  style={({ pressed }) => [styles.action, { backgroundColor: c.card, opacity: pressed ? 0.6 : 1 }]}
                >
                  <SymbolView name={a.icon as SymbolViewProps["name"]} size={20} tintColor={c.a} />
                  <Text style={{ color: c.text, fontSize: 13, fontWeight: "600" }}>{a.label}</Text>
                </Pressable>
              ))}
            </View>

            {minor !== 0 && (
              <>
                <Button
                  label={minor > 0 ? `They repaid all ${bare}` : `Repay all ${bare}`}
                  onPress={() => openAdd({ template: minor > 0 ? "friend_repay" : "repay_friend", person: id, amount: bare.replace(/[^0-9.]/g, "") })}
                />
                <Button label={minor > 0 ? "Send what they owe" : "Send what you owe"} onPress={() => Share.share({ message: oweText(ledger.position, ledger.rows) ?? "" }).catch(() => {})} />
              </>
            )}
            <Button label="Add what was already owed" onPress={() => router.push({ pathname: "/person-opening", params: { id } })} />

            <SectionTitle>History</SectionTitle>
            {ledger.rows.length === 0 ? (
              <Text style={{ color: c.muted, textAlign: "center", marginTop: 12 }}>Nothing between you yet.</Text>
            ) : (
              <Group>
                {/* newest first, as the server sends them */}
                {ledger.rows.map((r, i) => {
                  const up = r.change.minor > 0;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      key={r.transaction_id}
                      onPress={() => router.push({ pathname: "/txn/[id]", params: { id: r.transaction_id } })}
                      style={({ pressed }) => [
                        styles.row,
                        { backgroundColor: pressed ? c.line : c.card },
                        i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
                      ]}
                    >
                      <View style={[styles.icon, { backgroundColor: c.bg }]}>
                        <SymbolView name={templateIcon(r.template) as SymbolViewProps["name"]} size={16} tintColor={c.a} />
                      </View>
                      <View style={{ flex: 1, minWidth: 150, gap: 2 }}>
                        <Text
                          numberOfLines={2}
                          style={{ color: r.voided ? c.muted : c.text, fontSize: 16, fontWeight: "600", textDecorationLine: r.voided ? "line-through" : "none" }}
                        >
                          {r.memo || templateLabel(r.template)}
                        </Text>
                        <Text numberOfLines={1} style={{ color: c.muted, fontSize: 13 }}>
                          {[book ? dayLabel(r.occurred_on, book.summary.as_of) : dateText(r.occurred_on), r.memo ? templateLabel(r.template) : null, r.method ? METHOD_LABEL[r.method] : null, r.voided ? "Crossed out" : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                      <View style={{ alignItems: "flex-end", marginLeft: "auto", gap: 2 }}>
                        <Text style={{ color: r.voided ? c.muted : up ? c.in : c.out, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
                          {up ? `+${r.change.display}` : r.change.display}
                        </Text>
                        <Text style={{ color: c.muted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{thenStanding(r.position_after.minor, r.position_after.display)}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </Group>
            )}
            <SectionTitle>Details</SectionTitle>
            <Group>
              {detail("Name", name, rename, true)}
              {detail("Contact", contact ?? "None", editContact)}
            </Group>
            {saveError && <ErrorText>{saveError}</ErrorText>}
            <Button label="Remove name and contact" color={c.out} onPress={erase} disabled={busy} />
            <Text style={[styles.note, { color: c.muted }]}>
              + means they owe you more, − means you owe them more. A crossed-out entry stays listed but no longer counts.
            </Text>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  hero: { borderRadius: 18, padding: 20, alignItems: "center" },
  standing: { fontSize: 22, fontWeight: "700", textAlign: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  action: { flexGrow: 1, paddingHorizontal: 8, alignItems: "center", gap: 6, paddingVertical: 12, borderRadius: 14 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  icon: { width: 34, height: 34, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  note: { fontSize: 13, marginTop: 14, marginHorizontal: 4, lineHeight: 18 },
});
