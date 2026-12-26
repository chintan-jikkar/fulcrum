// Overview: net worth, this month's in and out, what's due, where the money went, and every account.
// Pull down to refresh. All figures are strings the API already formatted.
import { useState } from "react";
import { router } from "expo-router";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { Mark as BrandMark, accountFallback, ErrorText, Loading, CategoryMark } from "@/components/ui";
import type { Account, Rule } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { BudgetSummary } from "@/components/BudgetSummary";
import { TrendChart } from "@/components/TrendChart";
import { PaySummary } from "@/components/PaySummary";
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

function monthOnly(isoDate: string): string {
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long" });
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
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/account/[id]", params: { id: account.id } })}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : "transparent" },
        !last && { borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Mark account={account} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: c.text }]} numberOfLines={2}>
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

  if (!book) return <Loading error={error} />;

  const { summary, accounts } = book;
  const active = accounts.filter((a) => a.is_active);
  const tracked = book.rules.filter((r) => r.is_active);
  const due = tracked.filter((r) => r.remind);
  const upcoming = tracked
    .filter((r) => !r.remind)
    .sort((a, b) => a.next_due_on.localeCompare(b.next_due_on))
    .slice(0, 3);
  // Each row is its own total (subcategories aren't folded into parents); the server sorts biggest first.
  const parentName = (id?: string | null) => book.categories.find((k) => k.id === id)?.name;
  const spending = summary.month.categories.filter((k) => k.kind === "expense").slice(0, 6);

  // The server decides what counts as a big rise; the last point of the trend is today.
  const [before, latest] = book.trend.slice(-2);
  const rise = latest?.big_rise ? latest.change : null;
  // [card, writing, the pill behind In and Out]
  const pill = c.dark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.6)";
  const [heroColor, ink, chipColor] =
    summary.net_worth.minor < 0
      ? [c.redTint, c.redInk, pill]
      : rise
        ? [c.greenTint, c.greenInk, pill]
        : [c.hero, "#fff", "rgba(255,255,255,0.18)"];
  const chip = [styles.chip, { color: ink, backgroundColor: chipColor }];
  const addAccount = (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push("/account-new")}
      style={({ pressed }) => [styles.addAccount, { backgroundColor: active.length ? c.card : c.hero, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={{ color: active.length ? c.a : "#fff", fontSize: 16, fontWeight: "600" }}>+ Add account or card</Text>
    </Pressable>
  );

  const ruleRow = (r: Rule, sub: string, last: boolean) => (
    <Pressable
      accessibilityRole="button"
      key={r.id}
      onPress={() => ruleMenu(r, book)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : "transparent" },
        !last && { borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <BrandMark brand={r.brand} fallback={r.name[0] ?? "?"} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: c.text }]} numberOfLines={2}>{r.name}</Text>
        <Text style={[styles.rowSub, { color: r.days_until_due <= 1 ? c.warn : c.muted }]} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <Text style={[styles.rowAmount, { color: c.text }]}>{r.amount.display}</Text>
    </Pressable>
  );

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error && <ErrorText style={{ marginTop: 0 }}>{`${error} Showing what was last loaded. Pull down to try again.`}</ErrorText>}

      <View style={[styles.hero, { backgroundColor: heroColor }]}>
        <Text style={[styles.heroLabel, { color: ink }]}>NET WORTH</Text>
        <Text style={[styles.heroValue, { color: ink }]} adjustsFontSizeToFit numberOfLines={1}>
          {summary.net_worth.display}
        </Text>
        <View style={styles.chips}>
          <Text style={chip}>{`In ${summary.month.income.display}`}</Text>
          <Text style={chip}>{`Out ${summary.month.expense.display}`}</Text>
          {rise && summary.net_worth.minor >= 0 && (
            <Text style={chip}>{`Up ${rise.display} since ${monthOnly(before.date)}`}</Text>
          )}
          <Text style={[styles.heroMonth, { color: ink }]}>{monthName(summary.month.start)}</Text>
        </View>
      </View>

      {active.length === 0 && (
        <View style={styles.start}>
          {addAccount}
          <Text style={[styles.startHint, { color: c.muted }]}>Start with what&apos;s in your bank, wallet or cards today.</Text>
        </View>
      )}

      {due.length > 0 && (
        <View>
          <Text style={[styles.sectionTitle, { color: c.muted }]}>DUE SOON</Text>
          <View style={[styles.group, { backgroundColor: c.card }]}>
            {due.map((r, i) => ruleRow(r, `${dueText(r.days_until_due)} · tap for Paid or Skip`, i === due.length - 1))}
          </View>
        </View>
      )}

      <PaySummary periods={book.paydays} jobs={book.jobs.length} today={summary.as_of} />

      {spending.length > 0 && (
        <View>
          <Text style={[styles.sectionTitle, { color: c.muted }]}>SPENDING THIS MONTH</Text>
          <View style={[styles.group, { backgroundColor: c.card, paddingVertical: 6 }]}>
            {spending.map((k) => (
              <View key={k.id} style={styles.spendRow}>
                <View style={styles.spendTop}>
                  <CategoryMark icon={k.icon} color={k.color} size={20} />
                  <Text style={{ color: c.text, fontSize: 15, flexShrink: 1 }}>{k.parent_id ? `${parentName(k.parent_id)} › ${k.name}` : k.name}</Text>
                  <Text style={{ color: c.text, fontSize: 15, fontVariant: ["tabular-nums"], marginLeft: "auto" }}>{k.total.display}</Text>
                </View>
                <View style={[styles.bar, { backgroundColor: c.line }]}>
                  {/* share_bps comes from the server: a width, not money math */}
                  <View style={{ width: `${k.share_bps / 100}%`, height: "100%", borderRadius: 3, backgroundColor: k.color ?? c.a }} />
                </View>
              </View>
            ))}
          </View>
        </View>
      )}

      <BudgetSummary budgets={book.budgets} />

      <View>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.muted }]}>RECURRING PAYMENTS</Text>
        <View style={[styles.group, { backgroundColor: c.card }]}>
          {upcoming.map((r) => ruleRow(r, dueText(r.days_until_due), false))}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(tracked.length ? "/subscriptions" : "/subscription-new")}
            style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.line : "transparent" }]}
          >
            <Text style={{ color: c.a, fontSize: 16, fontWeight: "600", flexShrink: 1 }}>
              {tracked.length ? "See all" : "Add a subscription, transit pass or rent"}
            </Text>
          </Pressable>
        </View>
      </View>

      <TrendChart points={book.trend} />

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

      {active.length > 0 && <View style={styles.bottomAdd}>{addAccount}</View>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  spendRow: { paddingHorizontal: 14, paddingVertical: 8, gap: 6 },
  // Wraps, so that at large text sizes an amount drops to its own line instead of being cut off.
  spendTop: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", columnGap: 8 },
  bar: { height: 6, borderRadius: 3, overflow: "hidden" },
  addAccount: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  bottomAdd: { marginTop: 16 },
  start: { gap: 6, marginBottom: 4 },
  startHint: { fontSize: 13, textAlign: "center" },
  page: { padding: 16, paddingBottom: 24, gap: 8 },
  hero: { borderRadius: 22, padding: 20, gap: 6, marginBottom: 12 },
  heroLabel: { fontSize: 13, fontWeight: "600", letterSpacing: 1 },
  heroValue: { fontSize: 40, fontWeight: "700", fontVariant: ["tabular-nums"] },
  chips: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: "hidden",
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  heroMonth: { fontSize: 13 },
  sectionTitle: { fontSize: 13, fontWeight: "600", marginTop: 12, marginBottom: 6, marginLeft: 16 },
  group: { borderRadius: 16, overflow: "hidden" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingVertical: 12, paddingHorizontal: 14, gap: 12 },
  mark: { width: 36, height: 36, borderRadius: 9, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  markText: { fontSize: 15, fontWeight: "700" },
  rowBody: { flex: 1, minWidth: 150, gap: 2 },
  rowName: { fontSize: 16, fontWeight: "600" },
  rowSub: { fontSize: 13 },
  rowAmount: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"], marginLeft: "auto" },
});
