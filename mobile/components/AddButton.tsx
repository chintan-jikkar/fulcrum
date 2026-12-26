// The + in the tab bar, and the fan it opens when held: money out to the upper left, money in to the
// upper right. Slide onto one and lift, or lift first and tap one. The fan is a plain overlay, not a
// Modal, which could cancel the touch still in progress.
import { router, usePathname } from "expo-router";
import { SymbolView } from "expo-symbols";
import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  type GestureResponderEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { FAN, fanCentres, fanHit, type Quick } from "@/lib/fan";
import { useColors } from "@/lib/theme";

const HOLD_MS = 300;
// The same in both themes: white on each is over 5:1.
const LOOK = {
  spend: { label: "Money out", icon: "minus", color: "#c0392b" },
  income: { label: "Money in", icon: "plus", color: "#0f7551" },
} as const;

const openAdd = (quick?: Quick) => router.push(quick ? { pathname: "/add", params: { quick } } : "/add");

/** Where the + is while the fan is open, and the button under the finger. */
export type Fan = { x: number; y: number; on: Quick | null } | null;

/** The fan's state, kept beside <Tabs> so the overlay can cover the whole screen. */
export function useFan() {
  const [fan, setFan] = useState<Fan>(null);
  const path = usePathname();
  useEffect(() => setFan(null), [path]); // moving anywhere else closes it
  const close = useCallback(() => setFan(null), []);
  return { fan, setFan, close };
}

export function AddButton({ setFan }: { setFan: (fan: Fan) => void }) {
  const c = useColors();
  const view = useRef<ComponentRef<typeof View>>(null);
  const [pressed, setPressed] = useState(false);
  // One touch: where the + is, whether the fan is out, whether a tap can still count.
  const touch = useRef({ box: { x: 0, y: 0, w: 0, h: 0 }, fan: false, tap: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const centre = () => {
    const { x, y, w, h } = touch.current.box;
    return { x: x + w / 2, y: y + h / 2 };
  };
  const under = (e: GestureResponderEvent) => {
    const { x, y } = centre();
    return fanHit(e.nativeEvent.pageX, e.nativeEvent.pageY, x, y);
  };
  const inside = (e: GestureResponderEvent) => {
    const { x, y, w, h } = touch.current.box;
    const { pageX, pageY } = e.nativeEvent;
    return !w || (pageX >= x && pageX <= x + w && pageY >= y && pageY <= y + h);
  };
  const end = () => {
    clearTimeout(timer.current);
    setPressed(false);
  };

  return (
    <View
      ref={view}
      style={[styles.slot, { opacity: pressed ? 0.7 : 1 }]}
      accessible
      accessibilityRole="button"
      accessibilityLabel="Add transaction"
      accessibilityHint="Hold for money out or money in"
      accessibilityActions={[
        ...(Platform.OS === "android" ? [{ name: "activate" }] : []), // iOS uses onAccessibilityTap
        { name: "spend", label: LOOK.spend.label },
        { name: "income", label: LOOK.income.label },
      ]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) =>
        openAdd(actionName === "spend" || actionName === "income" ? actionName : undefined)
      }
      onAccessibilityTap={() => openAdd()}
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={() => {
        touch.current = { box: { x: 0, y: 0, w: 0, h: 0 }, fan: false, tap: true };
        view.current?.measureInWindow((x, y, w, h) => (touch.current.box = { x, y, w, h }));
        setPressed(true);
        timer.current = setTimeout(() => {
          if (!touch.current.box.w) return;
          touch.current.fan = true;
          setFan({ ...centre(), on: null });
        }, HOLD_MS);
      }}
      onResponderMove={(e) => {
        if (touch.current.fan) return setFan({ ...centre(), on: under(e) });
        if (touch.current.tap && !inside(e)) {
          touch.current.tap = false;
          end();
        }
      }}
      onResponderRelease={(e) => {
        end();
        if (!touch.current.fan) {
          if (touch.current.tap && inside(e)) openAdd();
          return;
        }
        const quick = under(e);
        setFan(quick ? null : { ...centre(), on: null }); // lifted elsewhere: stays open to be tapped
        if (quick) openAdd(quick);
      }}
      onResponderTerminate={() => {
        end();
        setFan(null);
      }}
    >
      <View style={[styles.circle, { backgroundColor: c.hero }]}>
        <SymbolView name="plus" tintColor="#fff" size={24} weight="semibold" />
      </View>
    </View>
  );
}

/** Mounted only while open, so closed it catches no touches and VoiceOver does not see it. */
export function AddFan({ fan, close }: { fan: NonNullable<Fan>; close: () => void }) {
  const out = useRef(new Animated.Value(0)).current; // 0 on the +, 1 in place
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (still) out.setValue(1);
      else Animated.spring(out, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true }).start();
    });
  }, [out]);

  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={close}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} style={[StyleSheet.absoluteFill, styles.dim]} />
      {fanCentres(fan.x, fan.y).map((b) => {
        const look = LOOK[b.quick];
        return (
          <Animated.View
            key={b.quick}
            style={[
              styles.spot,
              {
                left: b.x - styles.spot.width / 2,
                top: b.y - FAN.size / 2,
                opacity: out,
                transform: [
                  { translateX: out.interpolate({ inputRange: [0, 1], outputRange: [fan.x - b.x, 0] }) },
                  { translateY: out.interpolate({ inputRange: [0, 1], outputRange: [fan.y - b.y, 0] }) },
                ],
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={look.label}
              onPress={() => {
                close();
                openAdd(b.quick);
              }}
              style={({ pressed }) => [styles.choice, { transform: [{ scale: pressed || fan.on === b.quick ? 1.15 : 1 }] }]}
            >
              <View style={[styles.round, { backgroundColor: look.color }]}>
                <SymbolView name={look.icon} tintColor="#fff" size={28} weight="bold" />
              </View>
              <Text maxFontSizeMultiplier={1.3} style={styles.label}>{look.label}</Text>
            </Pressable>
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, alignItems: "center", justifyContent: "center" },
  circle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  dim: { backgroundColor: "rgba(0,0,0,0.6)" },
  spot: { position: "absolute", width: 96 },
  choice: { alignItems: "center" },
  round: { width: FAN.size, height: FAN.size, borderRadius: FAN.size / 2, alignItems: "center", justifyContent: "center" },
  label: { color: "#fff", fontSize: 13, fontWeight: "700", marginTop: 4 },
});
