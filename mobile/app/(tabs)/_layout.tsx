// The four tabs, with SF Symbols on iOS. Same order as the web app. The + in the middle of the
// bar is not a tab: it opens the add sheet (D-116).
import { router, Tabs } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView, type SymbolViewProps } from "expo-symbols";

import { useColors } from "@/lib/theme";

const TABS: { name: string; title: string; icon: SymbolViewProps["name"] }[] = [
  { name: "index", title: "Overview", icon: "square.grid.2x2" },
  { name: "activity", title: "Activity", icon: "list.bullet" },
  { name: "add-button", title: "Add transaction", icon: "plus" },
  { name: "friends", title: "Friends", icon: "person.2" },
  { name: "profile", title: "Profile", icon: "person.crop.circle" },
];

function AddButton() {
  const c = useColors();
  return (
    <Pressable
      onPress={() => router.push("/add")}
      accessibilityRole="button"
      accessibilityLabel="Add transaction"
      style={({ pressed }) => [styles.slot, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.circle, { backgroundColor: c.hero }]}>
        <SymbolView name="plus" tintColor="#fff" size={24} weight="semibold" />
      </View>
    </Pressable>
  );
}

export default function TabLayout() {
  const c = useColors();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: c.a,
        headerStyle: { backgroundColor: c.bg },
        headerTitleStyle: { color: c.text },
        headerShadowVisible: false,
        headerTitleAllowFontScaling: false, // the bar does not grow, so a scaled title is cut in half
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={
            t.name === "add-button"
              ? { title: t.title, tabBarButton: () => <AddButton /> }
              : { title: t.title, tabBarIcon: ({ color }) => <SymbolView name={t.icon} tintColor={color} size={24} /> }
          }
        />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, alignItems: "center", justifyContent: "center" },
  circle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
