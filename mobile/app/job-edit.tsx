// Add a job, or change its rate and pay calendar. The server checks every rule.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Button, Calendar, Chip, ChipWrap, Group, Loading, SectionTitle, CategoryMark } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { APP_NAME } from "@/lib/appName";
import { type Book, pickable, refreshBook, useBook } from "@/lib/book";
import { periodOf } from "@/lib/payPeriod";
import { useColors } from "@/lib/theme";

const WHOLE = /^\d{1,2}$/;

/** "2026-12-14" → "Mon, Dec 14". Built from parts so no timezone shifts it. */
const weekday = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
};

export default function JobEdit() {
  const { book, error } = useBook();
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!book) return <Loading error={error} />;
  return <Form key={id} book={book} id={id} />;
}

function Form({ book, id }: { book: Book; id?: string }) {
  const c = useColors();
  const [editing] = useState(() => book.jobs.find((j) => j.id === id));
  const accounts = book.accounts.filter((a) => a.is_active && (a.subtype === "cash" || a.subtype === "bank"));
  const categories = pickable(book.categories, "income");

  // A new job starts with what there is no choice about, and wages under Salary if it is there.
  const soleAccount = accounts.length === 1 ? accounts[0].id : "";
  const wages = categories.length === 1 ? categories[0] : categories.find((k) => k.label === "Salary");

  // What the boxes start with; a 0 is an empty box, so typing does not join it (22 → 220).
  // On an edit only what differs from this is sent.
  const [start] = useState(() => ({
    name: editing?.name ?? "",
    rate: plain(editing?.hourly_rate.display),
    frequency: editing?.pay_frequency ?? "biweekly",
    anchor: editing?.period_anchor_date ?? book.summary.as_of,
    lag: String(editing?.payday_lag_days || ""),
    holdback: String(editing?.holdback_periods || ""),
    withholding: Number(plain(editing?.withholding_display)) ? plain(editing?.withholding_display) : "",
    account: editing ? (editing.default_destination_account_id ?? "") : soleAccount,
    category: editing ? (editing.category_id ?? "") : (wages?.id ?? ""),
  }));
  const [f, setF] = useState(start);
  const set = (key: keyof typeof start) => (value: string) => setF((old) => ({ ...old, [key]: value }));
  const { busy, error, setError, run } = useSubmit();

  // Empty means 0. No preview while a box holds what the server would refuse.
  const lag = f.lag || "0";
  const holdback = f.holdback || "0";
  const now =
    WHOLE.test(lag) && Number(lag) <= 31 && WHOLE.test(holdback) && Number(holdback) <= 4
      ? periodOf(f.anchor, book.summary.as_of, f.frequency === "weekly" ? "weekly" : "biweekly", Number(lag), Number(holdback))
      : null;

  const done = async () => {
    await refreshBook();
    router.back();
  };

  const save = () =>
    run(async () => {
      const rate = toMinor(f.rate);
      // "22.5" percent is 2250 basis points: the same two-decimal join as for an amount.
      const withholding = toMinor(f.withholding || "0");
      if (!f.name.trim()) return setError("Give it a name.");
      if (!rate) return setError("Enter the hourly rate, like 18.50.");
      if (!WHOLE.test(lag) || !WHOLE.test(holdback)) return setError("Days and periods are whole numbers, 0 if none.");
      if (withholding === null) return setError("Enter withholding as a percent, like 12 or 12.5.");
      if (!f.account) return setError("Choose the account your pay goes into.");
      if (!f.category) return setError("Choose an income category.");
      const all = {
        name: f.name.trim(),
        hourly_rate_minor: rate,
        pay_frequency: f.frequency,
        period_anchor_date: f.anchor,
        payday_lag_days: Number(lag),
        holdback_periods: Number(holdback),
        withholding_bps: withholding,
        default_destination_account_id: f.account,
        category_id: f.category,
      };
      if (!editing) {
        await post("/wage/profiles", all);
      } else {
        const KEYS = {
          name: "name", rate: "hourly_rate_minor", frequency: "pay_frequency", anchor: "period_anchor_date", lag: "payday_lag_days",
          holdback: "holdback_periods", withholding: "withholding_bps", account: "default_destination_account_id", category: "category_id",
        } as const;
        const body = Object.fromEntries(
          (Object.keys(KEYS) as (keyof typeof KEYS)[]).filter((k) => (f[k] || "0") !== (start[k] || "0")).map((k) => [KEYS[k], all[KEYS[k]]]),
        );
        if (Object.keys(body).length) await post(`/wage/profiles/${editing.id}`, body);
      }
      await done();
    });

  const archive = () =>
    run(async () => {
      await post(`/wage/profiles/${editing!.id}/${editing!.is_active ? "archive" : "unarchive"}`);
      await done();
    });

  return (
    <FormSheet title={editing ? "Edit job" : "New job"} onSave={save} busy={busy} error={error}>
      <SectionTitle>Job</SectionTitle>
      <Group>
        <Field label="Name" value={f.name} onText={set("name")} placeholder="Harbor Cafe" autoFocus={!editing} />
        <Field label="Hourly rate" value={f.rate} onText={set("rate")} placeholder="18.50" keyboardType="decimal-pad" />
        <Field label="Withholding %" value={f.withholding} onText={set("withholding")} placeholder="0" keyboardType="decimal-pad" clearButtonMode="while-editing" />
      </Group>
      <Note>Withholding is your own rough figure for tax and deductions. {APP_NAME} does not work out real payroll tax.</Note>

      <SectionTitle>How often you are paid</SectionTitle>
      <ChipWrap>
        <Chip label="Weekly" on={f.frequency === "weekly"} onPress={() => set("frequency")("weekly")} />
        <Chip label="Every two weeks" on={f.frequency === "biweekly"} onPress={() => set("frequency")("biweekly")} />
      </ChipWrap>
      <Note>Paid twice a month, for example on the 1st and the 15th? That is not supported yet. Do not pick every two weeks for it: the dates would drift.</Note>

      <SectionTitle>When does a pay period start?</SectionTitle>
      <Note>Pick the first day of any one period. A pay stub shows it. Not sure? Change it until the dates below look right.</Note>
      <Calendar value={f.anchor} onChange={set("anchor")} />

      <SectionTitle>When the money comes</SectionTitle>
      <Group>
        <Field label="Days until payday" value={f.lag} onText={set("lag")} placeholder="0" keyboardType="number-pad" maxLength={2} clearButtonMode="while-editing" />
        <Field label="Pay periods held back" value={f.holdback} onText={set("holdback")} placeholder="0" keyboardType="number-pad" maxLength={1} clearButtonMode="while-editing" />
      </Group>
      {now && (
        <Note>
          The period you are in now: {weekday(now.start)} – {weekday(now.end)}. Paid {weekday(now.paid)}.
        </Note>
      )}
      <Note>Days until payday counts from the end of the period. Most jobs hold back 0 periods; if yours pays one period late, enter 1.</Note>

      <SectionTitle>Paid into</SectionTitle>
      <ChipWrap>
        {accounts.map((a) => (
          <Chip key={a.id} label={a.name} on={f.account === a.id} onPress={() => set("account")(a.id)} />
        ))}
      </ChipWrap>
      {accounts.length === 0 && <Note>Add a bank or cash account first.</Note>}

      <SectionTitle>Income category</SectionTitle>
      <ChipWrap>
        {categories.map((k) => (
          <Chip key={k.id} label={k.label} on={f.category === k.id} onPress={() => set("category")(k.id)} left={<CategoryMark icon={k.icon} color={k.color} size={20} />} />
        ))}
      </ChipWrap>
      {categories.length === 0 && <Note>Add an income category first, in Profile, under Categories.</Note>}

      {editing && (
        <>
          <Button label={editing.is_active ? "Archive job" : "Unarchive job"} color={editing.is_active ? c.out : undefined} onPress={archive} disabled={busy} />
          <Note>An archived job takes no new shifts. Its history stays.</Note>
        </>
      )}
    </FormSheet>
  );
}

