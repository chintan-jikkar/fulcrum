// Local reminders for card payments and recurring payments: scheduled on the phone, no push server.
// The dates come from the data the app already loaded (GET /recurring and GET /accounts), which
// reaches further ahead than GET /reminders/upcoming (only what is already in its window).
import { File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import type { Book } from "./book";
import { type Due, PREFIX, plan, stale } from "./reminderPlan";

// The on/off choice lives in a tiny file on the phone, like the appearance choice.
const saved = new File(Paths.document, "reminders.txt");
export const remindersOn = (): boolean => {
  try {
    return saved.exists && saved.textSync() === "on";
  } catch {
    return false;
  }
};

if (Platform.OS !== "web") {
  // Also show a reminder that fires while the app is open.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

/** Turn reminders on or off. Permission is asked here and nowhere else.
 *  Returns false if the user (or a past choice in Settings) refused. */
export async function setReminders(on: boolean, book: Book): Promise<boolean> {
  if (on) {
    const res = await Notifications.requestPermissionsAsync();
    const ok = res.granted || res.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
    if (!ok) return false;
  }
  if (!saved.exists) saved.create();
  saved.writeSync(on ? "on" : "off");
  await syncReminders(book);
  return true;
}

function dues(book: Book): Due[] {
  const subs: Due[] = book.rules
    .filter((r) => r.is_active)
    .map((r) => ({ kind: "sub", id: r.id, name: r.name, dueOn: r.next_due_on, remindDays: r.remind_days, url: "/subscriptions" }));
  const cards: Due[] = book.accounts.flatMap((a) =>
    // Nothing owed, or its statement paid, needs no reminder (sign checks, not money maths).
    a.is_active && a.credit?.next_due_on && a.balance.minor > 0 && a.credit.bill?.left.minor !== 0
      ? [{ kind: "card" as const, id: a.id, name: a.name, dueOn: a.credit.next_due_on, remindDays: 2, url: `/account/${a.id}` }]
      : [],
  );
  return [...subs, ...cards];
}

async function run(book: Book) {
  const wanted = remindersOn() ? plan(dues(book), new Date()) : [];
  const pending = await Notifications.getAllScheduledNotificationsAsync();
  for (const id of stale(pending.map((n) => n.identifier), wanted)) {
    await Notifications.cancelScheduledNotificationAsync(id);
  }
  // Scheduling an id that already exists replaces it, so this never makes duplicates.
  for (const p of wanted) {
    await Notifications.scheduleNotificationAsync({
      identifier: p.id,
      content: { title: p.title, body: p.body, data: { url: p.url } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: p.at },
    });
  }
}

// One sync at a time: two refreshes close together must not cancel each other's work.
let queue: Promise<void> = Promise.resolve();
export function syncReminders(book: Book): Promise<void> {
  if (Platform.OS === "web") return queue;
  queue = queue.then(() => run(book)).catch((e) => console.warn(`${PREFIX} could not schedule reminders`, e));
  return queue;
}

/** On sign-out: nothing of this user's stays scheduled or on screen, and the switch goes off. */
export function cancelReminders(): Promise<void> {
  if (Platform.OS === "web") return queue;
  // Queued behind any sync already running, so that one cannot schedule again afterwards.
  queue = queue
    .then(async () => {
      if (saved.exists) saved.writeSync("off");
      await Notifications.cancelAllScheduledNotificationsAsync();
      await Notifications.dismissAllNotificationsAsync();
      Notifications.clearLastNotificationResponse();
    })
    .catch((e) => console.warn(`${PREFIX} could not cancel reminders`, e));
  return queue;
}
