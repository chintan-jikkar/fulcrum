// The four tabs, with SF Symbols on iOS. Same order as the web app. The + in the middle of the
// bar is not a tab: it opens the add sheet (D-116), or when held a quick spend / income fan
// (D-118).
import { Tabs } from "expo-router";
import { useRef } from "react";
import { View } from "react-native";
import { SymbolView, type SymbolViewProps } from "expo-symbols";

import { AddButton, AddFan, type FanHandle } from "@/components/AddButton";
import { useColors } from "@/lib/theme";

const TABS: { name: string; title: string; icon: SymbolViewProps["name"] }[] = [
  { name: "index", title: "Overview", icon: "square.grid.2x2" },
  { name: "activity", title: "Activity", icon: "list.bullet" },
  { name: "add-button", title: "Add transaction", icon: "plus" },
  { name: "friends", title: "Friends", icon: "person.2" },
  { name: "profile", title: "Profile", icon: "person.crop.circle" },
];

export default function TabLayout() {
  const c = useColors();
  const fan = useRef<FanHandle>(null);
  return (
    <View style={{ flex: 1 }}>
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
                ? { title: t.title, tabBarButton: () => <AddButton fan={fan} /> }
                : { title: t.title, tabBarIcon: ({ color }) => <SymbolView name={t.icon} tintColor={color} size={24} /> }
            }
          />
        ))}
      </Tabs>
      <AddFan ref={fan} />
    </View>
  );
}
