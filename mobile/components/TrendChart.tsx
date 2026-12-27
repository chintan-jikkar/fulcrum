// Net worth at each month end, today last, as plain bars. The server's integers only set how
// tall a bar is drawn; every figure written out is the server's own text. Bars above the line
// are positive and bars below it negative.
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Group, SectionTitle } from "@/components/ui";
import type { TrendPoint } from "@/lib/api";
import { useColors } from "@/lib/theme";

const HEIGHT = 110;

const monthName = (iso: string) => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};

export function TrendChart({ points }: { points: TrendPoint[] }) {
  const c = useColors();
  const [showFigures, setShowFigures] = useState(false);
  const last = points.at(-1);
  // The last point is today, not a month end.
  const when = (i: number) => (i === points.length - 1 ? "today" : monthName(points[i].date));

  // Drawing only: where the zero line sits, and how much of the height each bar takes.
  const values = points.map((p) => p.net_worth.minor);
  const top = Math.max(0, ...values);
  const span = top - Math.min(0, ...values) || 1;
  const zero = (top / span) * HEIGHT;

  const highest = values.indexOf(Math.max(...values));
  const lowest = values.indexOf(Math.min(...values));
  const summary = !last
    ? ""
    : points.length === 1
      ? `Net worth trend. One point so far: ${last.net_worth.display} today.`
      : `Net worth trend, ${points.length} points. ${points[0].net_worth.display} in ${when(0)}, ${last.net_worth.display} today. Highest ${points[highest].net_worth.display}, ${when(highest)}. Lowest ${points[lowest].net_worth.display}, ${when(lowest)}.`;

  return (
    <View>
      <SectionTitle>Net worth trend</SectionTitle>
      <Group>
        <View style={styles.body}>
          {!last ? (
            <Text style={{ color: c.muted, fontSize: 15 }}>No history yet. It starts with your first transaction.</Text>
          ) : (
            <>
              <View accessible accessibilityRole="image" accessibilityLabel={summary} style={styles.chart}>
                <View style={[styles.bars, { justifyContent: points.length === 1 ? "flex-end" : "space-between" }]}>
                  {points.map((p) => {
                    const v = p.net_worth.minor;
                    const height = v === 0 ? 0 : Math.max((Math.abs(v) / span) * HEIGHT, 2);
                    return (
                      <View key={p.date} style={styles.slot}>
                        <View style={{ position: "absolute", left: 0, right: 0, top: v > 0 ? zero - height : zero, height, borderRadius: 3, backgroundColor: v < 0 ? c.out : c.a }} />
                      </View>
                    );
                  })}
                </View>
                <View style={[styles.zero, { top: zero, backgroundColor: c.muted }]} />
              </View>
              <View style={styles.ends}>
                {points.length > 1 && <Text style={[styles.small, { color: c.muted }]}>{monthName(points[0].date)}</Text>}
                <Text style={[styles.small, { color: c.muted, marginLeft: "auto" }]}>Today</Text>
              </View>
              <Text style={{ color: c.text, fontSize: 15, fontVariant: ["tabular-nums"] }}>
                {`Today ${last.net_worth.display}`}
                {last.change ? ` · change since ${when(points.length - 2)}: ${last.change.display.replace("-", "-\u2060")}` : ""}
              </Text>
              {points.length === 1 ? (
                <Text style={[styles.small, { color: c.muted }]}>A trend appears once there is a second month.</Text>
              ) : (
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFigures }} onPress={() => setShowFigures(!showFigures)} style={styles.toggle}>
                  <Text style={{ color: c.a, fontSize: 15, fontWeight: "600" }}>{showFigures ? "Hide the figures" : "Show the figures"}</Text>
                </Pressable>
              )}
              {showFigures &&
                [...points.keys()].reverse().map((i) => (
                  <View key={points[i].date} accessible style={styles.figure}>
                    <Text style={{ color: c.muted, fontSize: 14 }}>{i === points.length - 1 ? "Today" : monthName(points[i].date)}</Text>
                    <Text style={{ color: c.text, fontSize: 14, fontVariant: ["tabular-nums"], marginLeft: "auto" }}>{points[i].net_worth.display}</Text>
                  </View>
                ))}
            </>
          )}
        </View>
      </Group>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, gap: 8 },
  chart: { height: HEIGHT },
  bars: { flexDirection: "row", gap: 4, height: HEIGHT },
  slot: { flex: 1, maxWidth: 28 },
  zero: { position: "absolute", left: 0, right: 0, height: StyleSheet.hairlineWidth },
  ends: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  small: { fontSize: 13 },
  toggle: { minHeight: 44, justifyContent: "center" },
  figure: { flexDirection: "row", flexWrap: "wrap", columnGap: 8, paddingVertical: 4 },
});
