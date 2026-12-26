// Friends: who owes whom. Every figure comes from the server (CLAUDE.md §6).
// Tap a person for their history; "Split a bill" shares a bill you paid.
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { ActionSheetIOS, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { Group, SectionTitle, Loading } from "@/components/ui";
import { refreshBook, useBook } from "@/lib/book";
import { askOtherName, type Picked, pickContact, saveFriend } from "@/lib/contacts";
import { useColors } from "@/lib/theme";
import { standing } from "@/lib/txn";

export default function FriendsScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [refreshing, setRefreshing] = useState(false);

  if (!book) return <Loading error={loadError} />;

  const positions = new Map(book.summary.friends.map((f) => [f.counterparty_id, f]));
  const people = book.people.map((p) => ({ person: p, pos: positions.get(p.id) }));
  const open = people.filter((x) => x.pos && x.pos.position.minor !== 0);
  // Someone removed and settled has nothing left to show; their entries stay in Activity. The name is the server's (ledger.erase_counterparty).
  const removed = /^Removed person [0-9a-f]{12}$/;
  const settled = people.filter((x) => (!x.pos || x.pos.position.minor === 0) && !removed.test(x.person.name));

  const create = async (name: string, pick: Picked | null = null) => {
    if (!name.trim()) return;
    try {
      const id = await saveFriend(book.people, name, pick);
      if (id === null) return askOtherName(pick!, (renamed) => create(renamed.name, renamed));
      await refreshBook();
      // Someone already in the list: show them, so it does not look as if nothing happened.
      if (book.people.some((p) => p.id === id)) router.push({ pathname: "/person/[id]", params: { id } });
    } catch (e) {
      Alert.alert("Couldn't add them", e instanceof Error ? e.message : String(e));
    }
  };

  const typeName = () => Alert.prompt("Add a person", "Their name, as you'd say it.", (name) => create(name ?? ""));

  const addPerson = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Add a person", options: ["Choose from contacts", "Type a name", "Cancel"], cancelButtonIndex: 2 },
      async (i) => {
        if (i === 1) typeName();
        if (i !== 0) return;
        try {
          const pick = await pickContact();
          if (pick) await create(pick.name, pick);
        } catch (e) {
          Alert.alert("Couldn't open contacts", e instanceof Error ? e.message : String(e));
        }
      },
    );

  const list = (rows: typeof people) => (
    <Group>
      {rows.map(({ person, pos }, i) => {
        const minor = pos?.position.minor ?? 0;
        return (
          <Pressable
            accessibilityRole="button"
            key={person.id}
            onPress={() => router.push({ pathname: "/person/[id]", params: { id: person.id } })}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: pressed ? c.line : c.card },
              i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
            ]}
          >
            <View style={[styles.avatar, { backgroundColor: c.bg }]}>
              <Text allowFontScaling={false} style={{ color: c.a, fontWeight: "700", fontSize: 16 }}>{person.name[0]?.toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: c.text }]}>{person.name}</Text>
              <Text style={{ color: minor > 0 ? c.in : minor < 0 ? c.out : c.muted, fontSize: 14, fontWeight: minor ? "600" : "400" }}>
                {standing(minor, pos?.amount.display ?? "")}
              </Text>
            </View>
            <SymbolView name="chevron.right" size={14} tintColor={c.muted} />
          </Pressable>
        );
      })}
    </Group>
  );

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await refreshBook();
            setRefreshing(false);
          }}
        />
      }
    >
      <View style={styles.actions}>
        <Pressable onPress={() => router.push("/split")} accessibilityRole="button" accessibilityLabel="Split a bill" style={[styles.action, { backgroundColor: c.hero }]}>
          <SymbolView name="divide.circle" size={18} tintColor="#fff" />
          <Text style={styles.actionText}>Split a bill</Text>
        </Pressable>
        <Pressable onPress={addPerson} accessibilityRole="button" accessibilityLabel="Add person" style={[styles.action, { backgroundColor: c.card }]}>
          <SymbolView name="person.badge.plus" size={18} tintColor={c.a} />
          <Text style={[styles.actionText, { color: c.a }]}>Add person</Text>
        </Pressable>
      </View>

      {people.length === 0 && (
        <Text style={[styles.empty, { color: c.muted }]}>
          No one yet. Add a person, or lend to someone from the + sheet.
        </Text>
      )}
      {open.length > 0 && (
        <>
          <SectionTitle>Open</SectionTitle>
          {list(open)}
        </>
      )}
      {settled.length > 0 && (
        <>
          <SectionTitle>Settled up</SectionTitle>
          {list(settled)}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 24 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 6 },
  action: { flexGrow: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", paddingVertical: 13, borderRadius: 14 },
  actionText: { color: "#fff", fontSize: 16, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  name: { fontSize: 17, fontWeight: "600" },
  empty: { textAlign: "center", marginTop: 30, fontSize: 15, lineHeight: 21 },
});
