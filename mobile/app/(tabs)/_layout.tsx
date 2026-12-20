// The four tabs, with SF Symbols on iOS. Same order as the web app.
import { router, Tabs } from "expo-router";
import { Pressable } from "react-native";
import { SymbolView, type SymbolViewProps } from "expo-symbols";

import { useColors } from "@/lib/theme";

const TABS: { name: string; title: string; icon: SymbolViewProps["name"] }[] = [
  { name: "index", title: "Overview", icon: "square.grid.2x2" },
  { name: "activity", title: "Activity", icon: "list.bullet" },
  { name: "friends", title: "Friends", icon: "person.2" },
  { name: "settings", title: "Settings", icon: "gearshape" },
];

export default function TabLayout() {
  const c = useColors();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: c.a,
        headerStyle: { backgroundColor: c.bg },
        headerTitleStyle: { color: c.text },
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line },
        // The + in every tab's header opens the add sheet (app/add.tsx).
        headerRight: () => (
          <Pressable onPress={() => router.push("/add")} hitSlop={12} style={{ marginRight: 16 }} accessibilityLabel="Add transaction">
            <SymbolView name="plus.circle.fill" tintColor={c.a} size={28} />
          </Pressable>
        ),
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarIcon: ({ color }) => <SymbolView name={t.icon} tintColor={color} size={24} />,
          }}
        />
      ))}
    </Tabs>
  );
}
