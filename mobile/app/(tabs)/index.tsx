// Overview: net worth, this month's in and out, and every account's balance.
// Pull down to refresh. All figures are strings the API already formatted.
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { type Account, loadOverview, logoUrl, type Overview } from "@/lib/api";
import { type Colors, useColors } from "@/lib/theme";

const SECTIONS: { title: string; subtypes: Account["subtype"][] }[] = [
  { title: "Cash & bank", subtypes: ["cash", "bank"] },
  { title: "Credit cards", subtypes: ["credit_card"] },
];

function monthName(isoDate: string): string {
  // "2026-12-01" → "December 2026". Built from the parts so the phone's timezone can't shift it.
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function dueText(days: number): string {
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

/** The brand's logo on its colour, or a letter tile when the API knows no brand. */
function Mark({ account, c }: { account: Account; c: Colors & { dark: boolean } }) {
  const [failed, setFailed] = useState(false);
  const brand = account.brand;
  return (
    <View style={[styles.mark, { backgroundColor: brand?.color ?? c.line }]}>
      <Text style={[styles.markText, { color: brand ? "#fff" : c.muted }]}>
        {brand?.mark ?? (account.subtype === "cash" ? "$" : account.name[0])}
      </Text>
      {brand && !failed && (
        <Image
          source={{ uri: logoUrl(brand, c.dark) }}
          style={StyleSheet.absoluteFill}
          onError={() => setFailed(true)}
        />
      )}
    </View>
  );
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
    <View style={[styles.row, !last && { borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <Mark account={account} c={c} />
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
    </View>
  );
}

export default function OverviewScreen() {
  const c = useColors();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await loadOverview());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!data) {
    return (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        {error ? (
          <Text style={{ color: c.out, textAlign: "center" }}>{`Can't reach the API.\n${error}`}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  const { summary, accounts } = data;
  const active = accounts.filter((a) => a.is_active);

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  page: { padding: 16, paddingBottom: 40, gap: 8 },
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
