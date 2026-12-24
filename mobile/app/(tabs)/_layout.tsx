// The four tabs, with SF Symbols on iOS. Same order as the web app.
import { Tabs } from "expo-router";
import { View } from "react-native";
import { SymbolView, type SymbolViewProps } from "expo-symbols";

import Fab, { showFab } from "@/components/Fab";

import { useColors } from "@/lib/theme";

const TABS: { name: string; title: string; icon: SymbolViewProps["name"] }[] = [
  { name: "index", title: "Overview", icon: "square.grid.2x2" },
  { name: "activity", title: "Activity", icon: "list.bullet" },
  { name: "friends", title: "Friends", icon: "person.2" },
  { name: "profile", title: "Profile", icon: "person.crop.circle" },
];

export default function TabLayout() {
  const c = useColors();
  return (
    <View style={{ flex: 1 }}>
    <Tabs
      screenListeners={{ focus: showFab }}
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
          options={{
            title: t.title,
            tabBarIcon: ({ color }) => <SymbolView name={t.icon} tintColor={color} size={24} />,
          }}
        />
      ))}
    </Tabs>
      <Fab />
    </View>
  );
}
