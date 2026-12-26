// "Is this already in your balance?" (D-112): asked when an entry is dated before the day an
// account's balance was set. Shared by the add sheet, import and payday.
import { useState } from "react";
import { Text } from "react-native";

import { Chip, ChipWrap, SectionTitle } from "@/components/ui";
import { type Entry, lastAnswer, typedAfter, typedText } from "@/lib/alreadyCounted";
import type { Account } from "@/lib/api";
import { keepAnswer, keptAnswers } from "@/lib/countedMemory";
import { useColors } from "@/lib/theme";

export function useAlreadyCounted(accounts: Account[], entries: Entry[], preset?: boolean) {
  const [kept] = useState(keptAnswers);
  const typed = typedAfter(accounts, entries);
  const key = typed.map((t) => t.id).join();
  // A tap answers for the accounts shown; other accounts are asked again. A preset answers for any.
  const [picked, setPicked] = useState(preset === undefined ? null : { key: null as string | null, yes: preset });
  const answer = picked && (picked.key === null || picked.key === key) ? picked.yes : lastAnswer(typed, kept);
  return {
    typed,
    answer,
    // What was answered on this screen (or came with it), not what was remembered from before.
    tapped: typed.length && picked && (picked.key === null || picked.key === key) ? picked.yes : undefined,
    setAnswer: (yes: boolean) => setPicked({ key, yes }),
    missing: typed.length && answer === null ? "Say if it's already in your balance" : null,
    yes: typed.length > 0 && answer === true, // send already_counted
    keep: () => {
      if (typed.length && answer !== null) keepAnswer(typed.map((t) => t.id), answer);
    },
  };
}

export function AlreadyCounted({ counted, after }: { counted: ReturnType<typeof useAlreadyCounted>; after?: string }) {
  const c = useColors();
  if (!counted.typed.length) return null;
  return (
    <>
      <SectionTitle>Is this already in your balance?</SectionTitle>
      <Text style={{ color: c.muted, fontSize: 14, marginHorizontal: 4, marginBottom: 8 }}>{typedText(counted.typed, after)}</Text>
      <ChipWrap>
        <Chip label="Yes, already in it" on={counted.answer === true} onPress={() => counted.setAnswer(true)} />
        <Chip label="No, change the balance" on={counted.answer === false} onPress={() => counted.setAnswer(false)} />
      </ChipWrap>
    </>
  );
}
