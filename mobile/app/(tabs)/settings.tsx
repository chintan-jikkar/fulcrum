// Settings: profile, accounts (including archived ones), categories, subscriptions, and which
// server the app talks to. Colours follow the phone's light/dark setting.
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Group, Mark, SectionTitle, accountFallback } from "@/components/ui";
import { API_URL, post } from "@/lib/api";
import { refreshBook, useBook } from "@/lib/book";
import { onScrollFab } from "@/components/Fab";
import { useColors } from "@/lib/theme";

function Row({
  label,
  detail,
  onPress,
  left,
  first,
  tint,
}: {
  label: string;
  detail?: string;
  onPress?: () => void;
  left?: React.ReactNode;
  first?: boolean;
  tint?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : c.card },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      {left}
      <Text style={{ color: tint ?? c.text, fontSize: 16, flex: 1 }} numberOfLines={1}>
        {label}
      </Text>
      {detail ? (
        <Text style={{ color: c.muted, fontSize: 15, maxWidth: "55%" }} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
      {onPress && !tint && <SymbolView name="chevron.right" size={13} tintColor={c.muted} />}
    </Pressable>
  );
}

export default function SettingsScreen() {
  const c = useColors();
  const { book } = useBook();
  if (!book) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.bg }}>
        <ActivityIndicator />
      </View>
    );
  }
  const { profile } = book;
  const phoneZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const saveProfile = async (body: object) => {
    try {
      await post("/me", body);
      await refreshBook(); // "today" and this month can move with the timezone
    } catch (e) {
      Alert.alert("Couldn't save", e instanceof Error ? e.message : String(e));
    }
  };

  const editName = () =>
    Alert.prompt("Your name", undefined, (name) => name?.trim() && saveProfile({ display_name: name.trim() }), "plain-text", profile.display_name);

  const editZone = () =>
    Alert.alert(
      "Timezone",
      `Days and months are counted in ${profile.timezone}.${phoneZone !== profile.timezone ? ` This phone is in ${phoneZone}.` : ""}`,
      [
        { text: "Cancel", style: "cancel" },
        ...(phoneZone !== profile.timezone ? [{ text: `Use ${phoneZone}`, onPress: () => saveProfile({ timezone: phoneZone }) }] : []),
      ],
    );

  const cashBank = book.accounts.filter((a) => ["cash", "bank", "credit_card"].includes(a.subtype));
  const active = cashBank.filter((a) => a.is_active);
  const archived = cashBank.filter((a) => !a.is_active);
  const openAccount = (id: string) => router.push({ pathname: "/account/[id]", params: { id } });

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} onScroll={onScrollFab} scrollEventThrottle={16}>
      <SectionTitle>Profile</SectionTitle>
      <Group>
        <Row first label="Name" detail={profile.display_name} onPress={editName} />
        <Row label="Timezone" detail={profile.timezone} onPress={editZone} />
      </Group>

      <SectionTitle>Accounts</SectionTitle>
      <Group>
        {active.map((a, i) => (
          <Row
            key={a.id}
            first={i === 0}
            label={a.name}
            detail={a.balance.display}
            onPress={() => openAccount(a.id)}
            left={<Mark brand={a.brand} fallback={accountFallback(a)} size={28} />}
          />
        ))}
        <Row first={active.length === 0} label="+ Add account or card" tint={c.a} onPress={() => router.push("/account-new")} />
      </Group>
      {archived.length > 0 && (
        <>
          <SectionTitle>Archived</SectionTitle>
          <Group>
            {archived.map((a, i) => (
              <Row
                key={a.id}
                first={i === 0}
                label={a.name}
                detail="archived"
                onPress={() => openAccount(a.id)}
                left={<Mark brand={a.brand} fallback={accountFallback(a)} size={28} />}
              />
            ))}
          </Group>
        </>
      )}

      <SectionTitle>Spending</SectionTitle>
      <Group>
        <Row first label="Categories" detail={`${book.categories.filter((k) => !k.is_archived).length}`} onPress={() => router.push("/categories")} />
        <Row label="Subscriptions" detail={`${book.rules.filter((r) => r.is_active).length} active`} onPress={() => router.push("/subscriptions")} />
      </Group>

      <SectionTitle>About</SectionTitle>
      <Group>
        <Row first label="Server" detail={API_URL.replace(/^https?:\/\//, "")} />
        <Row label="Appearance" detail="Follows the phone" />
      </Group>
      <Text style={[styles.foot, { color: c.muted }]}>Parity · every figure is worked out by the server, never on the phone.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 100 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  foot: { textAlign: "center", fontSize: 12, marginTop: 24 },
});
