// Log a shift, or change or delete one. A shift inside a confirmed pay period is shown but
// cannot be changed: the recorded pay was worked out from it.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Text } from "react-native";

import { Field, FormSheet, Note, useSubmit } from "@/components/Form";
import { Button, Calendar, Chip, ChipWrap, Group, Loading, SectionTitle } from "@/components/ui";
import { plain, toMinor } from "@/lib/amount";
import { post } from "@/lib/api";
import { type Book, refreshBook, useBook } from "@/lib/book";
import { confirmedPeriod, periodDates } from "@/lib/pay";
import { useColors } from "@/lib/theme";
import { dayLabel } from "@/lib/txn";

// Hours are sent to the server as text, never as a number with a decimal point.
const HOURS = /^\d{1,2}(\.\d{1,2})?$/;

export default function ShiftEdit() {
  const { book, error } = useBook();
  const { id } = useLocalSearchParams<{ id?: string }>();
  if (!book) return <Loading error={error} />;
  return <Form key={id} book={book} id={id} />;
}

function Form({ book, id }: { book: Book; id?: string }) {
  const c = useColors();
  const today = book.summary.as_of;
  const [editing] = useState(() => book.shifts.find((s) => s.id === id));
  const jobs = book.jobs.filter((j) => j.is_active);
  const [job, setJob] = useState(editing?.profile_id ?? jobs[0]?.id ?? "");
  const [day, setDay] = useState(editing?.worked_on ?? today);
  const [hours, setHours] = useState(editing?.hours ?? "");
  const [rate, setRate] = useState(plain(editing?.rate_override?.display));
  const [note, setNote] = useState(editing?.note ?? "");
  const { busy, error, setError, run } = useSubmit();
  const jobName = book.jobs.find((j) => j.id === job)?.name ?? "";

  const locked = editing && confirmedPeriod(book.paydays, editing.profile_id, editing.worked_on);
  if (locked) {
    return (
      <FormSheet title="Shift">
        <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginTop: 12 }}>{`${jobName}: ${dayLabel(editing.worked_on, today)}, ${editing.hours} hours`}</Text>
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 22, marginTop: 10 }}>
          {`You confirmed the pay for ${periodDates(locked, today)}, so its shifts are locked. The recorded pay was worked out from them.`}
        </Text>
        <Note>To change this shift, open that pay and cross it out first. You can confirm the payday again afterwards.</Note>
        {locked.transaction_id && (
          <Button label="Open the recorded pay" onPress={() => router.replace({ pathname: "/txn/[id]", params: { id: locked.transaction_id! } })} />
        )}
      </FormSheet>
    );
  }

  const done = async () => {
    await refreshBook();
    router.back();
  };

  const save = () =>
    run(async () => {
      const worked = hours.trim().replace(",", ".");
      const override = rate.trim() ? toMinor(rate) : null;
      if (!job) return setError("Choose a job.");
      if (!HOURS.test(worked)) return setError("Enter hours like 7.50.");
      if (rate.trim() && !override) return setError("Enter the rate in dollars and cents, like 20.00 (two decimals at most), or leave it empty.");
      if (!editing) {
        await post("/wage/shifts", { profile_id: job, worked_on: day, hours: worked, ...(override && { rate_override_minor: override }), note: note.trim() });
      } else {
        // Send only what changed. A rate sent as null goes back to the job's rate; leaving it
        // out keeps what the shift has.
        const body: Record<string, unknown> = {};
        if (day !== editing.worked_on) body.worked_on = day;
        if (worked !== editing.hours) body.hours = worked;
        if (rate !== plain(editing.rate_override?.display)) body.rate_override_minor = override;
        if (note.trim() !== editing.note) body.note = note.trim();
        if (Object.keys(body).length) await post(`/wage/shifts/${editing.id}`, body);
      }
      await done();
    });

  const remove = () =>
    Alert.alert("Delete this shift?", `${dayLabel(editing!.worked_on, today)}, ${editing!.hours} hours.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          run(async () => {
            await post(`/wage/shifts/${editing!.id}/delete`);
            await done();
          }),
      },
    ]);

  return (
    <FormSheet title={editing ? "Edit shift" : "Log a shift"} onSave={save} busy={busy} error={error}>
      {editing ? (
        <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", textAlign: "center", marginTop: 12 }}>{jobName}</Text>
      ) : (
        <>
          <SectionTitle>Job</SectionTitle>
          <ChipWrap>
            {jobs.map((j) => (
              <Chip key={j.id} label={j.name} on={job === j.id} onPress={() => setJob(j.id)} />
            ))}
          </ChipWrap>
        </>
      )}
      <SectionTitle>Hours</SectionTitle>
      <Group>
        <Field label="Hours worked" value={hours} onText={setHours} placeholder="7.50" keyboardType="decimal-pad" />
        <Field label="Other rate" value={rate} onText={setRate} placeholder="Job's rate" keyboardType="decimal-pad" />
        <Field label="Note" value={note} onText={setNote} placeholder="Optional" />
      </Group>
      <Note>Hours are decimal: seven and a half hours is 7.50.</Note>
      <SectionTitle>Day worked</SectionTitle>
      <Calendar value={day} onChange={setDay} />
      {editing && <Button label="Delete shift" color={c.out} onPress={remove} disabled={busy} />}
    </FormSheet>
  );
}
