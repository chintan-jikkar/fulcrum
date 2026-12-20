// Overview: net worth, this month's in and out, what's due, where the money went, and every account.
// Pull down to refresh. All figures are strings the API already formatted.
import { useState } from "react";
import { router } from "expo-router";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { Mark as BrandMark, accountFallback } from "@/components/ui";
import type { Account } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { onScrollFab } from "@/components/Fab";
import { type Colors, useColors } from "@/lib/theme";
import { ruleMenu } from "@/lib/rules";
import { dueText } from "@/lib/txn";

const SECTIONS: { title: string; subtypes: Account["subtype"][] }[] = [
  { title: "Cash & bank", subtypes: ["cash", "bank"] },
  { title: "Credit cards", subtypes: ["credit_card"] },
];

function monthName(isoDate: string): string {
  // "2026-12-01" → "December 2026". Built from the parts so the phone's timezone can't shift it.
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function Mark({ account }: { account: Account }) {
  return <BrandMark brand={account.brand} fallback={accountFallback(account)} />;
}

function AccountRow({ account, c, last }: { account: Account; c: Colors & { dark: boolean }; last: boolean }) {
  const credit = account.credit;
  const sub = credit
    ? credit.limit
      ? `${credit.available?.display} left of ${credit.limit.display}`
      : "No limit set"
    : account.subtype === "cash"
      ? "Cash"
      : "Bank";
  const due = credit?.days_until_due ?? null;
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/account/[id]", params: { id: account.id } })}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : "transparent" },
        !last && { borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Mark account={account} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: c.text }]} numberOfLines={1}>
          {account.name}
          {account.last4 ? <Text style={{ color: c.muted }}>{`  ••${account.last4}`}</Text> : null}
        </Text>
        <Text style={[styles.rowSub, { color: c.muted }]} numberOfLines={1}>
          {sub}
        </Text>
        {due != null && (
          <Text style={[styles.rowSub, { color: due <= 3 ? c.warn : c.muted, fontWeight: due <= 3 ? "600" : "400" }]}>
            {`Payment ${dueText(due)}`}
          </Text>
        )}
      </View>
      <Text style={[styles.rowAmount, { color: c.text }]}>{account.balance.display}</Text>
    </Pressable>
  );
}

export default function OverviewScreen() {
  const c = useColors();
  const { book, error } = useBook();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await refreshBook();
    setRefreshing(false);
  };

  if (!book) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        {error ? (
          <>
            <Text style={{ color: c.out, textAlign: "center" }}>{`Can't load your accounts.\n${error}`}</Text>
            <Pressable onPress={refreshBook} style={{ marginTop: 16, padding: 12 }}>
              <Text style={{ color: c.a, fontSize: 17, fontWeight: "600" }}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  const { summary, accounts } = book;
  const active = accounts.filter((a) => a.is_active);
  const due = book.rules.filter((r) => r.is_active && r.remind);
  // Each row is its own total (subcategories aren't folded into parents); the server sorts biggest first.
  const parentName = (id?: string | null) => book.categories.find((k) => k.id === id)?.name;
  const spending = summary.month.categories.filter((k) => k.kind === "expense").slice(0, 6);

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      onScroll={onScrollFab}
      scrollEventThrottle={16}
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      <View style={[styles.hero, { backgroundColor: c.hero }]}>
        <Text style={styles.heroLabel}>NET WORTH</Text>
        <Text style={styles.heroValue} adjustsFontSizeToFit numberOfLines={1}>
          {summary.net_worth.display}
        </Text>
        <View style={styles.chips}>
          <Text style={styles.chip}>{`In ${summary.month.income.display}`}</Text>
          <Text style={styles.chip}>{`Out ${summary.month.expense.display}`}</Text>
          <Text style={styles.heroMonth}>{monthName(summary.month.start)}</Text>
        </View>
      </View>

      {due.length > 0 && (
        <View>
          <Text style={[styles.sectionTitle, { color: c.muted }]}>DUE SOON</Text>
          <View style={[styles.group, { backgroundColor: c.card }]}>
            {due.map((r, i) => (
              <Pressable
                key={r.id}
                onPress={() => ruleMenu(r)}
                style={({ pressed }) => [
                  styles.row,
                  { backgroundColor: pressed ? c.line : "transparent" },
                  i < due.length - 1 && { borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
                ]}
              >
                <BrandMark brand={r.brand} fallback={r.name[0] ?? "?"} />
                <View style={styles.rowBody}>
                  <Text style={[styles.rowName, { color: c.text }]} numberOfLines={1}>{r.name}</Text>
                  <Text style={[styles.rowSub, { color: r.days_until_due <= 1 ? c.warn : c.muted }]} numberOfLines={1}>
                    {`${dueText(r.days_until_due)} · tap for Paid or Skip`}
                  </Text>
                </View>
                <Text style={[styles.rowAmount, { color: c.text }]}>{r.amount.display}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {spending.length > 0 && (
        <View>
          <Text style={[styles.sectionTitle, { color: c.muted }]}>SPENDING THIS MONTH</Text>
          <View style={[styles.group, { backgroundColor: c.card, paddingVertical: 6 }]}>
            {spending.map((k) => (
              <View key={k.id} style={styles.spendRow}>
                <View style={styles.spendTop}>
                  <Text style={{ color: c.text, fontSize: 15 }}>{k.parent_id ? `${parentName(k.parent_id)} › ${k.name}` : k.name}</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontVariant: ["tabular-nums"] }}>{k.total.display}</Text>
                </View>
                <View style={[styles.bar, { backgroundColor: c.line }]}>
                  {/* share_bps comes from the server: a width, not money math */}
                  <View style={{ width: `${k.share_bps / 100}%`, height: "100%", borderRadius: 3, backgroundColor: c.a }} />
                </View>
              </View>
            ))}
          </View>
        </View>
      )}

      {SECTIONS.map(({ title, subtypes }) => {
        const list = active.filter((a) => subtypes.includes(a.subtype));
        if (list.length === 0) return null;
        return (
          <View key={title}>
            <Text style={[styles.sectionTitle, { color: c.muted }]}>{title.toUpperCase()}</Text>
            <View style={[styles.group, { backgroundColor: c.card }]}>
              {list.map((a, i) => (
                <AccountRow key={a.id} account={a} c={c} last={i === list.length - 1} />
              ))}
            </View>
          </View>
        );
      })}

      <Pressable
        onPress={() => router.push("/account-new")}
        style={({ pressed }) => [styles.addAccount, { backgroundColor: c.card, opacity: pressed ? 0.7 : 1 }]}
      >
        <Text style={{ color: c.a, fontSize: 16, fontWeight: "600" }}>+ Add account or card</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  spendRow: { paddingHorizontal: 14, paddingVertical: 8, gap: 6 },
  spendTop: { flexDirection: "row", justifyContent: "space-between" },
  bar: { height: 6, borderRadius: 3, overflow: "hidden" },
  addAccount: { marginTop: 16, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  page: { padding: 16, paddingBottom: 100, gap: 8 },
  hero: { borderRadius: 22, padding: 20, gap: 6, marginBottom: 12 },
  heroLabel: { color: "rgba(255,255,255,0.8)", fontSize: 13, fontWeight: "600", letterSpacing: 1 },
  heroValue: { color: "#fff", fontSize: 40, fontWeight: "700", fontVariant: ["tabular-nums"] },
  chips: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" },
  chip: {
    color: "#fff",
    backgroundColor: "rgba(255,255,255,0.18)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: "hidden",
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  heroMonth: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  sectionTitle: { fontSize: 13, fontWeight: "600", marginTop: 12, marginBottom: 6, marginLeft: 16 },
  group: { borderRadius: 16, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 14, gap: 12 },
  mark: { width: 36, height: 36, borderRadius: 9, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  markText: { fontSize: 15, fontWeight: "700" },
  rowBody: { flex: 1, gap: 2 },
  rowName: { fontSize: 16, fontWeight: "600" },
  rowSub: { fontSize: 13 },
  rowAmount: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
