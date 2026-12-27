// One account: its balance, card details if it's a card, and every transaction that touched it.
// "Pay card" starts from the bank the card is tied to (D-075).
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import Imports from "@/components/Imports";
import TxnList from "@/components/TxnList";
import { Mark, accountFallback, Loading } from "@/components/ui";
import { post } from "@/lib/api";
import { bpsText } from "@/lib/apr";
import { refreshBook, useBook } from "@/lib/book";
import { openAdd } from "@/lib/preset";
import { useColors } from "@/lib/theme";
import { dateText } from "@/lib/words";
import { dueText } from "@/lib/txn";

const KIND: Record<string, string> = { cash: "Cash", bank: "Bank account", credit_card: "Credit card" };

export default function AccountScreen() {
  const c = useColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { book, error: loadError } = useBook();
  const account = book?.accounts.find((a) => a.id === id);
  if (!book) return <Loading error={loadError} />;
  if (!account) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const credit = account.credit;
  const isCard = account.subtype === "credit_card";
  const bill = credit?.bill ?? null;
  const pay = (amount: string) => openAdd({ template: "card_payment", a: id, b: credit?.linked_bank_id ?? undefined, amount: amount.replace(/[^0-9.]/g, "") });
  const txns = book.transactions.filter((t) => t.legs.some((l) => l.account_id === id));

  const archive = () =>
    Alert.alert(
      account.is_active ? `Archive ${account.name}?` : `Restore ${account.name}?`,
      account.is_active
        ? "It disappears from pickers and the Overview. Its history stays, and you can restore it from Profile."
        : "It comes back to pickers and the Overview.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: account.is_active ? "Archive" : "Restore",
          style: account.is_active ? "destructive" : "default",
          onPress: async () => {
            try {
              await post(`/accounts/${id}/${account.is_active ? "archive" : "unarchive"}`);
              await refreshBook();
              if (account.is_active) router.back();
            } catch (e) {
              Alert.alert("Couldn't do that", e instanceof Error ? e.message : String(e));
            }
          },
        },
      ],
    );

  const facts: [string, string][] = credit
    ? [
        ["Limit", credit.limit?.display ?? "Not set"],
        ...(credit.available ? ([["Available", credit.available.display]] as [string, string][]) : []),
        ...(credit.utilization_display ? ([["Used", credit.utilization_display]] as [string, string][]) : []),
        // Nothing owed, nothing due: a date there only teaches people to ignore dates.
        ...(credit.next_due_on && account.balance.minor > 0
          ? ([["Next payment", `${credit.days_until_due != null ? dueText(credit.days_until_due) : "due"} · ${dateText(credit.next_due_on)}`]] as [string, string][])
          : []),
        // Entered ahead of its day: said here, or two people pay the same bill.
        ...txns
          .filter((t) => t.template === "card_payment" && !t.voided_at && t.occurred_on > book.summary.as_of)
          .map((t): [string, string] => [`Payment set for ${dateText(t.occurred_on)}`, t.amount.display]),
        ...(bill
          ? ([
              [`Statement of ${dateText(bill.closed_on)}`, bill.amount.display],
              ["Paid since then", bill.paid.display],
              ["Still to pay of it", bill.left.display],
            ] as [string, string][])
          : []),
        ...(credit.statement_day ? ([["Statement day", `${credit.statement_day} of each month`]] as [string, string][]) : credit.due_day ? ([["Statement day", "Add it in Edit to see each bill"]] as [string, string][]) : []),
        ...(credit.due_day ? ([["Payment day", `${credit.due_day} of each month`]] as [string, string][]) : []),
        ...(credit.apr_bps != null ? ([["Interest rate (APR)", `${bpsText(credit.apr_bps)}%`]] as [string, string][]) : []),
        ...(credit.linked_bank_name ? ([["Paid from", credit.linked_bank_name]] as [string, string][]) : []),
      ]
    : [];

  const header = (
    <View style={{ padding: 16, paddingBottom: 0 }}>
      <View style={[styles.hero, { backgroundColor: c.card }]}>
        <Mark brand={account.brand} fallback={accountFallback(account)} size={48} />
        <Text style={[styles.kind, { color: c.muted }]}>
          {KIND[account.subtype] ?? account.subtype}
          {account.last4 ? ` ••${account.last4}` : ""}
          {account.is_active ? "" : " · archived"}
        </Text>
        <Text style={[styles.balance, { color: c.text }]} numberOfLines={1} adjustsFontSizeToFit>{isCard ? account.balance.display.replace(/^-/, "") : account.balance.display}</Text>
        <Text style={{ color: c.muted, fontSize: 14 }}>{!isCard ? "balance" : account.balance.minor < 0 ? "in credit: the bank owes you this" : "owed"}</Text>
      </View>

      {facts.length > 0 && (
        <View style={[styles.facts, { backgroundColor: c.card }]}>
          {facts.map(([k, v], i) => (
            <View key={k} style={[styles.fact, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
              <Text style={{ color: c.muted, fontSize: 15 }}>{k}</Text>
              <Text style={{ color: c.text, fontSize: 15, marginLeft: "auto" }}>{v}</Text>
            </View>
          ))}
        </View>
      )}

      {account.is_active && (
        <View style={styles.actions}>
          <Btn label={account.subtype === "cash" ? "Correct balance" : "Match my bank"} c={c} onPress={() => router.push({ pathname: "/match", params: { id } })} />
        </View>
      )}

      {isCard && account.is_active && account.balance.minor > 0 && (
        <View style={styles.actions}>
          {bill && bill.left.minor > 0 && bill.left.minor !== account.balance.minor && (
            <Btn label={`Pay statement ${bill.left.display}`} c={c} onPress={() => pay(bill.left.display)} />
          )}
          <Btn label={`Pay all ${account.balance.display}`} c={c} onPress={() => pay(account.balance.display)} />
        </View>
      )}

      {isCard && account.is_active && (
        <View style={styles.actions}>
          <Btn label="Card details (on this iPhone)" c={c} onPress={() => router.push({ pathname: "/card-vault", params: { id } })} />
        </View>
      )}

      <View style={styles.actions}>
        {isCard && account.is_active && (
          <Btn label="Pay card" filled c={c} onPress={() => openAdd({ template: "card_payment", a: id, b: credit?.linked_bank_id ?? undefined })} />
        )}
        <Btn label="Edit" c={c} onPress={() => router.push({ pathname: "/account-edit", params: { id } })} />
        <Btn label={account.is_active ? "Archive" : "Restore"} c={c} onPress={archive} />
      </View>

      <Imports accountId={id} canImport={account.is_active} accounts={book.accounts} />
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: account.name }} />
      <TxnList txns={txns} today={book.summary.as_of} header={header} empty="Nothing on this account yet." />
    </>
  );
}

function Btn({ label, onPress, filled, c }: { label: string; onPress: () => void; filled?: boolean; c: ReturnType<typeof useColors> }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.btn, { backgroundColor: filled ? c.hero : c.card, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={{ color: filled ? "#fff" : c.a, fontSize: 16, fontWeight: "600", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 18, padding: 20, alignItems: "center", gap: 4 },
  kind: { fontSize: 14, marginTop: 8 },
  balance: { fontSize: 38, fontWeight: "700", fontVariant: ["tabular-nums"] },
  facts: { borderRadius: 16, marginTop: 12, overflow: "hidden" },
  fact: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 12 },
  actions: { flexDirection: "row", gap: 8, marginTop: 12 },
  btn: { justifyContent: "center", flex: 1, alignItems: "center", paddingVertical: 12, minHeight: 44, borderRadius: 12 },
});
