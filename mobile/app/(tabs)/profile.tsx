// Profile: who you are at the top, then everything you can set, in groups:
// Account (name, timezone) · Money (accounts and cards, archived) · Spending (categories,
// recurring payments) · App (appearance, server, version) · Your data (export, delete, privacy).
// Colours follow the phone.
import Constants from "expo-constants";
import { useState } from "react";
import { router } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { ActionSheetIOS, Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { onScrollFab } from "@/components/Fab";
import { Group, Mark, SectionTitle, accountFallback, Loading, LegalLinks, confirmSignOut } from "@/components/ui";
import { API_URL, post } from "@/lib/api";
import { APP_NAME } from "@/lib/appName";
import { authOff, useSession } from "@/lib/auth";
import { refreshBook, useBook } from "@/lib/book";
import { shareExport } from "@/lib/export";
import { remindersOn, setReminders } from "@/lib/reminders";
import { LOOKS, getLook, setLook, useColors } from "@/lib/theme";

function Row({
  label,
  detail,
  onPress,
  left,
  icon,
  first,
  tint,
  right,
}: {
  label: string;
  detail?: string;
  onPress?: () => void;
  left?: React.ReactNode;
  icon?: SymbolViewProps["name"];
  first?: boolean;
  tint?: string;
  right?: React.ReactNode; // a control on the right, such as a switch
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      disabled={!onPress}
      accessible={!right} // let VoiceOver reach the control itself
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.line : c.card },
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
      ]}
    >
      {icon && (
        <View style={[styles.icon, { backgroundColor: c.hero }]}>
          <SymbolView name={icon} tintColor="#fff" size={16} />
        </View>
      )}
      {left}
      <Text style={{ color: tint ?? c.text, fontSize: 16, flex: 1, minWidth: 90 }} numberOfLines={2}>
        {label}
      </Text>
      {detail ? (
        <Text style={{ color: c.muted, fontSize: 15, maxWidth: "100%", marginLeft: "auto" }} numberOfLines={2}>
          {detail}
        </Text>
      ) : null}
      {right}
      {onPress && !tint && <SymbolView name="chevron.right" size={13} tintColor={c.muted} />}
    </Pressable>
  );
}

export default function ProfileScreen() {
  const c = useColors();
  const { book, error: loadError } = useBook();
  const [look, setLookState] = useState(getLook);
  const [reminders, setRemindersState] = useState(remindersOn);
  const [exporting, setExporting] = useState(false);
  const { who } = useSession();
  if (!book) return <Loading error={loadError} />;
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


  const pickLook = () =>

    ActionSheetIOS.showActionSheetWithOptions(

      { title: "Appearance", options: [...LOOKS.map(([, l]) => l), "Cancel"], cancelButtonIndex: LOOKS.length },

      (i) => {

        if (i >= LOOKS.length) return;

        setLook(LOOKS[i][0]);

        setLookState(LOOKS[i][0]);

      },

    );


  const toggleReminders = async (on: boolean) => {
    setRemindersState(on);
    try {
      if (!(await setReminders(on, book))) {
        setRemindersState(false);
        Alert.alert("Notifications are off", `Allow notifications for ${APP_NAME} in Settings, then turn reminders on.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Open Settings", onPress: () => Linking.openSettings() },
        ]);
      }
    } catch (e) {
      setRemindersState(remindersOn());
      Alert.alert("Couldn't change reminders", e instanceof Error ? e.message : String(e));
    }
  };

  const exportData = async (kind: "xlsx" | "json" | "csv") => {
    if (exporting) return;
    setExporting(true);
    try {
      await shareExport(kind);
    } catch (e) {
      Alert.alert("Couldn't export", e instanceof Error ? e.message : String(e));
    }
    setExporting(false);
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

  const mine = book.accounts.filter((a) => ["cash", "bank", "credit_card"].includes(a.subtype));
  const active = mine.filter((a) => a.is_active);
  const archived = mine.filter((a) => !a.is_active);
  const openAccount = (id: string) => router.push({ pathname: "/account/[id]", params: { id } });
  const people = book.people.length;

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.page} onScroll={onScrollFab} scrollEventThrottle={16}>
      {/* Who you are */}
      <Pressable accessibilityRole="button" onPress={editName} style={({ pressed }) => [styles.card, { backgroundColor: c.card, opacity: pressed ? 0.8 : 1 }]}>
        <View style={[styles.avatar, { backgroundColor: c.hero }]}>
          <Text style={styles.avatarText} allowFontScaling={false}>{(profile.display_name.trim()[0] ?? "?").toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontSize: 21, fontWeight: "700" }} numberOfLines={2}>
            {profile.display_name}
          </Text>
          <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={3}>
            {`${active.length} accounts · ${people} ${people === 1 ? "person" : "people"}`}
          </Text>
        </View>
        <SymbolView name="pencil" size={16} tintColor={c.muted} />
      </Pressable>

      <SectionTitle>Account</SectionTitle>
      <Group>
        <Row first icon="person.fill" label="Name" detail={profile.display_name} onPress={editName} />
        <Row icon="globe" label="Timezone" detail={profile.timezone} onPress={editZone} />
        {!authOff && <Row icon="person.fill" label="Signed in as" detail={who} />}
        {!authOff && <Row icon="rectangle.portrait.and.arrow.right" label="Sign out" onPress={confirmSignOut} />}
      </Group>

      <SectionTitle>Money</SectionTitle>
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
          <SectionTitle>Archived accounts</SectionTitle>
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
        <Row
          first
          icon="tag.fill"
          label="Categories"
          detail={`${book.categories.filter((k) => !k.is_archived).length}`}
          onPress={() => router.push("/categories")}
        />
        <Row
          icon="arrow.triangle.2.circlepath"
          label="Recurring payments"
          detail={`${book.rules.filter((r) => r.is_active).length} active`}
          onPress={() => router.push("/subscriptions")}
        />
      </Group>

      <SectionTitle>App</SectionTitle>
      <Group>
        <Row
          first
          icon="circle.lefthalf.filled"
          label="Appearance"
          detail={LOOKS.find(([v]) => v === look)![1]}
          onPress={pickLook}
        />
        <Row
          icon="bell.fill"
          label="Reminders"
          right={
            <Switch
              value={reminders}
              onValueChange={toggleReminders}
              accessibilityLabel="Reminders for card payments and recurring payments"
            />
          }
        />
        <Row icon="wave.3.right" label="Wallet taps" onPress={() => router.push("/wallet-setup")} />
        <Row icon="server.rack" label="Server" detail={API_URL.replace(/^https?:\/\//, "")} />
        <Row icon="info.circle.fill" label="Version" detail={Constants.expoConfig?.version ?? "dev"} />
      </Group>
      <SectionTitle>Your data</SectionTitle>
      <Group>
        <Row first icon="tablecells" label="Excel workbook" onPress={() => exportData("xlsx")} />
        <Row icon="square.and.arrow.up" label="Full backup (JSON)" onPress={() => exportData("json")} />
        <Row icon="doc.text.fill" label="Transactions (CSV)" onPress={() => exportData("csv")} />
        <Row icon="square.and.arrow.down" label="Load a backup" onPress={() => router.push("/restore")} />
        <Row icon="trash.fill" label="Delete account" tint={c.out} onPress={() => router.push("/delete-account")} />
      </Group>
      <Text style={[styles.note, { color: c.muted }]}>
        The full backup is the file that can be loaded into a new account. It is not password-protected, and saved card numbers are not in it.
      </Text>
      <LegalLinks />

      <Text style={[styles.foot, { color: c.muted }]}>{APP_NAME} · every figure is worked out by the server, never on the phone.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 100 },
  card: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16, borderRadius: 18 },
  avatar: { width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 26, fontWeight: "700" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13, minHeight: 44 },
  icon: { width: 28, height: 28, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  note: { fontSize: 13, lineHeight: 18, marginTop: 8, marginHorizontal: 4 },
  foot: { textAlign: "center", fontSize: 12, marginTop: 24 },
});
