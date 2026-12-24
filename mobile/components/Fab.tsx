// The floating + in the bottom-right corner of the tabs: opens the add sheet. It slides away
// while you scroll down and comes back when you scroll up (or reach the top, or switch tabs).
// Each tab's list passes `onScroll={onScrollFab}` and `scrollEventThrottle={16}`.
import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Animated, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/lib/theme";

const shown = new Animated.Value(1);
let visible = true;
let lastY = 0;
const STEP = 12; // points of scroll before it reacts, so a jittery finger doesn't flicker it

function set(v: boolean) {
  if (v === visible) return;
  visible = v;
  Animated.timing(shown, { toValue: v ? 1 : 0, duration: 180, useNativeDriver: true }).start();
}

export function showFab() {
  lastY = 0;
  set(true);
}

export function onScrollFab(e: NativeSyntheticEvent<NativeScrollEvent>) {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  const y = contentOffset.y + contentInsetTop(e);
  if (y <= 0) return showFab();
  if (y + layoutMeasurement.height >= contentSize.height) return; // bottom bounce isn't "scrolling up"
  const dy = y - lastY;
  if (Math.abs(dy) < STEP) return;
  set(dy < 0);
  lastY = y;
}

// Large-title headers start the offset negative (by the header's height); count from the top of the content.
const contentInsetTop = (e: NativeSyntheticEvent<NativeScrollEvent>) => e.nativeEvent.contentInset?.top ?? 0;

export default function Fab() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      style={[
        styles.wrap,
        {
          bottom: insets.bottom + 49 + 16, // above the tab bar
          opacity: shown,
          transform: [{ translateX: shown.interpolate({ inputRange: [0, 1], outputRange: [110, 0] }) }],
        },
      ]}
    >
      <Pressable
        onPress={() => router.push("/add")}
        accessibilityRole="button"
        accessibilityLabel="Add transaction"
        style={({ pressed }) => [styles.btn, { backgroundColor: c.hero, transform: [{ scale: pressed ? 0.92 : 1 }] }]}
      >
        <SymbolView name="plus" tintColor="#fff" size={26} weight="semibold" />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", right: 20 },
  btn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
});
