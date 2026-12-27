// On an account's page: "Import a statement", and every unfinished import (of any account, since
// there is a limit across them all).
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useSubmit } from "@/components/Form";
import { Button, ErrorText, Group, SectionTitle } from "@/components/ui";
import { type Account, get } from "@/lib/api";
import { expiryDay, type ImportSummary } from "@/lib/importRow";
import { importStatement } from "@/lib/statement";
import { useColors } from "@/lib/theme";

const open = (id: string) => router.push({ pathname: "/import/[id]", params: { id } });

export default function Imports({ accountId, canImport, accounts }: { accountId: string; canImport: boolean; accounts: Account[] }) {
  const c = useColors();
  const [drafts, setDrafts] = useState<ImportSummary[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const { busy, error, run } = useSubmit();

  const load = useCallback(() => {
    get<ImportSummary[]>("/imports")
      .then((all) => {
        setDrafts(all.filter((i) => !i.committed_at));
        setListError(null);
      })
      .catch((e) => setListError(e instanceof Error ? e.message : String(e)));
  }, []);
  useFocusEffect(load); // again on the way back from a review

  const pick = () =>
    run(async () => {
      const id = await importStatement(accountId);
      if (id) open(id);
    });

  return (
    <View>
      {canImport && <Button label={busy ? "Reading the statement…" : "Import a statement"} onPress={pick} disabled={busy} />}
      {error && <ErrorText>{error}</ErrorText>}
      {listError && <ErrorText>{`Can't load unfinished imports. ${listError}`}</ErrorText>}
      {drafts.length > 0 && (
        <>
          <SectionTitle>Unfinished imports</SectionTitle>
          <Group>
            {drafts.map((d, i) => (
              <Pressable
                key={d.id}
                accessibilityRole="button"
                onPress={() => open(d.id)}
                style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
              >
                <Text style={{ color: c.text, fontSize: 16 }}>
                  {`${accounts.find((a) => a.id === d.account_id)?.name ?? "Account"} · ${d.rows} ${d.rows === 1 ? "row" : "rows"}`}
                </Text>
                <Text style={{ color: c.muted, fontSize: 13 }}>{`Not added yet. Kept until ${expiryDay(d.expires_at)}.`}</Text>
              </Pressable>
            ))}
          </Group>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 44, gap: 2 },
});
