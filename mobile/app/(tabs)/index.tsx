// Overview, kept to what is worth a glance: net worth, what needs attention, the accounts, and a way
// to the rest. Pull down to refresh. All figures are strings the API already formatted.
import { useState } from "react";
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { isOver } from "@/components/BudgetRow";
import { PaydayCard } from "@/components/PaydayCard";
import { accountFallback, ErrorText, Group, Loading, Mark, Row, SectionTitle } from "@/components/ui";
import type { Account, Rule } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { type Colors, useColors } from "@/lib/theme";
import { ruleMenu } from "@/lib/rules";
import { dueText } from "@/lib/txn";
import { billLine, budgetLeft, cardWords } from "@/lib/words";

function monthOnly(isoDate: string): string {
  // "2026-12-01" → "December". Built from the parts so the phone's timezone can't shift it.
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long" });
}

function AccountRow({ account, c, first }: { account: Account; c: Colors & { dark: boolean }; first: boolean }) {
  const credit = account.credit;
  const { amount, sub } = credit ? cardWords(account.balance, credit.available) : { amount: account.balance.display, sub: null };
  const due = credit?.days_until_due ?? null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/account/[id]", params: { id: account.id } })}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : "transparent" },
        !first && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Mark brand={account.brand} fallback={accountFallback(account)} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: c.text }]} numberOfLines={2}>{account.name}</Text>
        {sub && <Text style={[styles.rowSub, { color: c.muted }]}>{sub}</Text>}
        {due != null && due <= 3 && account.balance.minor > 0 && (
          <Text style={[styles.rowSub, credit?.bill?.left.minor === 0 ? { color: c.muted } : { color: c.warn, fontWeight: "600" }]}>{billLine(credit?.bill ?? null, dueText(due))}</Text>
        )}
      </View>
      <Text style={[styles.rowAmount, { color: c.text }]}>{amount}</Text>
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
  // Cash and bank first, then cards.
  const active = accounts
    .filter((a) => a.is_active && ["cash", "bank", "credit_card"].includes(a.subtype))
    .sort((a, b) => Number(a.subtype === "credit_card") - Number(b.subtype === "credit_card"));
  const tracked = book.rules.filter((r) => r.is_active); // the server sends the soonest first
  const due = tracked.filter((r) => r.remind);
  const paydays = book.paydays.filter((p) => p.status === "due");
  const over = book.budgets.filter(isOver);
  const next = tracked[0];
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
  const up = rise && summary.net_worth.minor >= 0 ? `Up ${rise.display} since ${monthOnly(before.date)}` : null;

  const ruleRow = (r: Rule, first: boolean) => (
    <Pressable
      accessibilityRole="button"
      key={r.id}
      onPress={() => ruleMenu(r, book)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : "transparent" },
        !first && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Mark brand={r.brand} fallback={r.name[0] ?? "?"} />
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: c.text }]} numberOfLines={2}>{r.name}</Text>
        <Text style={[styles.rowSub, { color: r.days_until_due <= 1 ? c.warn : c.muted }]}>
          {`${dueText(r.days_until_due)} · tap for Paid or Skip`}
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

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[`Net worth ${summary.net_worth.display}`, `in ${summary.month.income.display}`, `out ${summary.month.expense.display} this month`, up].filter(Boolean).join(", ")}
        accessibilityHint="Shows this month"
        onPress={() => router.push("/month")}
        style={({ pressed }) => [styles.hero, { backgroundColor: heroColor, opacity: pressed ? 0.8 : 1 }]}
      >
        <View style={styles.heroTop}>
          <Text style={[styles.heroLabel, { color: ink }]}>NET WORTH</Text>
          <SymbolView name="chevron.right" size={14} tintColor={ink} />
        </View>
        <Text style={[styles.heroValue, { color: ink }]} adjustsFontSizeToFit numberOfLines={1}>
          {summary.net_worth.display}
        </Text>
        {up && <Text style={[styles.heroUp, { color: ink }]}>{up}</Text>}
        <View style={styles.chips}>
          <Text style={chip}>{`In ${summary.month.income.display}`}</Text>
          <Text style={chip}>{`Out ${summary.month.expense.display}`}</Text>
          <Text style={[styles.heroMonth, { color: ink }]}>this month</Text>
        </View>
      </Pressable>

      {active.length === 0 && (
        <View style={styles.start}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/account-new")}
            style={({ pressed }) => [styles.addAccount, { backgroundColor: c.hero, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={{ color: "#fff", fontSize: 16, fontWeight: "600" }}>+ Add account or card</Text>
          </Pressable>
          <Text style={[styles.startHint, { color: c.muted }]}>Start with what&apos;s in your bank, wallet or cards today.</Text>
        </View>
      )}

      {due.length + paydays.length + over.length > 0 && (
        <View>
          <SectionTitle>Needs attention</SectionTitle>
          <View style={styles.attention}>
            {due.length > 0 && <Group>{due.map((r, i) => ruleRow(r, i === 0))}</Group>}
            {paydays.length > 0 && (
              <View>
                {paydays.map((p) => (
                  <PaydayCard key={`${p.profile_id} ${p.period_start}`} period={p} today={summary.as_of} />
                ))}
              </View>
            )}
            {over.length > 0 && (
              <Group>
                {over.map((b, i) => (
                  <Row key={b.id} first={i === 0} label={`${b.category_name} · over budget`} detail={budgetLeft(b.left)} onPress={() => router.push("/budgets")} />
                ))}
              </Group>
            )}
          </View>
        </View>
      )}

      {active.length > 0 && (
        <View>
          <SectionTitle>Accounts</SectionTitle>
          <Group>
            {active.map((a, i) => (
              <AccountRow key={a.id} account={a} c={c} first={i === 0} />
            ))}
            <Row label="+ Add account or card" tint={c.a} onPress={() => router.push("/account-new")} />
          </Group>
        </View>
      )}

      <View>
        <SectionTitle>More</SectionTitle>
        <Group>
          <Row first label="Money in and out" detail={summary.month.expense.display} onPress={() => router.push("/month")} />
          <Row
            label="Budgets"
            detail={book.budgets.length === 0 ? "Set up" : over.length ? `${over.length} over` : "none over"}
            onPress={() => router.push("/budgets")}
          />
          <Row
            label="Recurring payments"
            detail={next ? `${next.name} ${dueText(next.days_until_due).replace(/^due /, "")}` : "Set up"}
            onPress={() => router.push(next ? "/subscriptions" : "/subscription-new")}
          />
          <Row label="Jobs and pay" detail={book.jobs.length ? undefined : "Set up"} onPress={() => router.push("/pay")} />
        </Group>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  addAccount: { borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  start: { gap: 6 },
  startHint: { fontSize: 13, textAlign: "center" },
  page: { padding: 16, paddingBottom: 32, gap: 16 },
  hero: { borderRadius: 22, padding: 20, gap: 6 },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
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
  heroUp: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
  attention: { gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingVertical: 9, paddingHorizontal: 14, gap: 12 },
  rowBody: { flex: 1, minWidth: 150, gap: 2 },
  rowName: { fontSize: 16, fontWeight: "600" },
  rowSub: { fontSize: 13 },
  rowAmount: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"], marginLeft: "auto" },
});
