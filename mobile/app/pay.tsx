// Jobs and pay: paydays to confirm, your jobs, pay periods and logged shifts. Every pay figure
// for a period that is not confirmed is an estimate worked out by the server.
import { router, Stack } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Note } from "@/components/Form";
import { PaydayCard } from "@/components/PaydayCard";
import { Button, Group, Loading, SectionTitle } from "@/components/ui";
import type { Ahead } from "@/lib/api";
import { useBook } from "@/lib/book";
import { confirmedPeriod, confirmPayday, periodDates, periodStatus } from "@/lib/pay";
import { useColors } from "@/lib/theme";
import { dayLabel, dueText } from "@/lib/txn";
import { aheadNotes, leftWords } from "@/lib/words";

/** One tappable row: text on the left, a figure that drops below it at large text sizes. */
function Row({ title, lines, figure, note, first, onPress }: { title: string; lines: string[]; figure?: string; note?: string; first: boolean; onPress?: () => void }) {
  const c = useColors();
  const look = [styles.row, { backgroundColor: c.card }, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }];
  const body = (
    <>
      <View style={styles.rowBody}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
        {lines.map((l, i) => (
          <Text key={i} style={{ color: c.muted, fontSize: 13 }}>{l}</Text>
        ))}
      </View>
      {figure && (
        <View style={{ alignItems: "flex-end", marginLeft: "auto" }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{figure}</Text>
          {note && <Text style={{ color: c.muted, fontSize: 12 }}>{note}</Text>}
        </View>
      )}
    </>
  );
  // A row with nothing to tap is plain text, so VoiceOver does not call it a dimmed button.
  if (!onPress) return <View accessible style={look}>{body}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [look, pressed && { backgroundColor: c.line }]}>
      {body}
    </Pressable>
  );
}

/** What is due by the next payday (D-127). Every figure is the server's. */
function BeforePayday({ ahead, today }: { ahead: Ahead; today: string }) {
  const left = leftWords(ahead.left);
  return (
    <>
      <SectionTitle>Before payday</SectionTitle>
      <Group>
        <Row
          first
          title={`Payday ${dayLabel(ahead.payday_on, today)}`}
          lines={[ahead.jobs.join(", ")]}
          figure={ahead.pay.display}
          note="estimate so far"
        />
        <Row title="In cash and bank now" lines={[]} figure={ahead.in_hand.display} first={false} />
        {ahead.due.map((d, i) => (
          <Row
            key={i}
            first={false}
            title={d.name}
            lines={[`${dayLabel(d.due_on, today)} · ${dueText(d.days_until_due)}`]}
            figure={d.amount?.display ?? "Not known"}
            onPress={() => router.push(d.account_id ? { pathname: "/account/[id]", params: { id: d.account_id } } : "/subscriptions")}
          />
        ))}
        <Row title={left.title} lines={aheadNotes(ahead)} figure={left.figure} first={false} />
      </Group>
    </>
  );
}

export default function PayScreen() {
  const c = useColors();
  const { book, error } = useBook();
  if (!book) return <Loading error={error} />;
  const { jobs, shifts, paydays } = book;
  const today = book.summary.as_of;
  const active = jobs.filter((j) => j.is_active);
  const jobName = (id: string) => jobs.find((j) => j.id === id)?.name ?? "";

  return (
    <>
      <Stack.Screen options={{ title: "Jobs and pay" }} />
      <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
        {paydays
          .filter((p) => p.status === "due")
          .map((p) => (
            <PaydayCard key={`${p.profile_id} ${p.period_start}`} period={p} today={today} />
          ))}
        {active.length > 0 && <Button label="Log a shift" filled onPress={() => router.push("/shift-edit")} />}

        {book.ahead && <BeforePayday ahead={book.ahead} today={today} />}

        <SectionTitle>Jobs</SectionTitle>
        {jobs.length > 0 && (
          <Group>
            {jobs.map((j, i) => (
              <Row
                key={j.id}
                first={i === 0}
                title={j.name}
                lines={[`${j.pay_frequency === "weekly" ? "Paid weekly" : "Paid every two weeks"}${j.is_active ? "" : " · archived"}`]}
                figure={j.hourly_rate.display}
                note="an hour"
                onPress={() => router.push({ pathname: "/job-edit", params: { id: j.id } })}
              />
            ))}
          </Group>
        )}
        <Button label="Add a job" onPress={() => router.push("/job-edit")} />

        {paydays.length > 0 && (
          <>
            <SectionTitle>Pay periods</SectionTitle>
            <Group>
              {paydays.map((p, i) => {
                const paid = p.status === "confirmed";
                const ready = (p.status === "due" || p.status === "expected") && p.gross.minor > 0;
                return (
                  <Row
                    key={`${p.profile_id} ${p.period_start}`}
                    first={i === 0}
                    title={p.profile_name}
                    lines={[
                      `${periodDates(p, today)} · ${p.hours} hours`,
                      periodStatus(p, today),
                      ...(paid ? [`Estimate was ${p.net.display} · difference ${p.difference?.display}`] : [`Before withholding ${p.gross.display}`]),
                    ]}
                    figure={paid ? p.actual?.display : p.net.display}
                    note={paid ? "received" : "estimate"}
                    onPress={
                      paid && p.transaction_id
                        ? () => router.push({ pathname: "/txn/[id]", params: { id: p.transaction_id! } })
                        : ready
                          ? () => router.push(confirmPayday(p))
                          : undefined
                    }
                  />
                );
              })}
            </Group>
            <Note>An estimate is your hours times the rate, less the withholding you set. It is not recorded as money until you confirm it.</Note>
          </>
        )}

        {shifts.length > 0 && (
          <>
            <SectionTitle>Shifts</SectionTitle>
            <Group>
              {shifts.map((s, i) => (
                <Row
                  key={s.id}
                  first={i === 0}
                  title={dayLabel(s.worked_on, today)}
                  lines={[
                    jobName(s.profile_id),
                    ...(s.note ? [s.note] : []),
                    ...(s.rate_override ? [`At ${s.rate_override.display} an hour`] : []),
                    ...(confirmedPeriod(paydays, s.profile_id, s.worked_on) ? ["Locked: pay confirmed"] : []),
                  ]}
                  figure={`${s.hours} h`}
                  onPress={() => router.push({ pathname: "/shift-edit", params: { id: s.id } })}
                />
              ))}
            </Group>
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, minHeight: 44 },
  rowBody: { flex: 1, minWidth: 160, gap: 2 },
});
