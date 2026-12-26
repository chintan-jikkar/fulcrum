// The + in the tab bar, and the fan it opens when held: spend to the upper left, income to the
// upper right. Slide onto one and lift, or lift first and tap one. The fan is a plain overlay, not a
// Modal, which could cancel the touch still in progress.
import { router, usePathname } from "expo-router";
import { SymbolView } from "expo-symbols";
import { type ComponentRef, type Ref, type RefObject, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  Animated,
  type GestureResponderEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { FAN, fanCentres, fanHit, type Quick } from "@/lib/fan";
import { reduceMotion } from "@/lib/motion";
import { useColors } from "@/lib/theme";

const HOLD_MS = 300;
// The same in both themes: white on each is over 5:1.
const LOOK = {
  spend: { label: "Spend", icon: "minus", color: "#c0392b" },
  income: { label: "Income", icon: "plus", color: "#0f7551" },
} as const;

const openAdd = (quick?: Quick) => router.push(quick ? { pathname: "/add", params: { quick } } : "/add");

/** What the + tells the fan. The fan keeps its own state, so a moving finger redraws only the fan
 *  and never the tabs behind it. */
export type FanHandle = { open: (x: number, y: number) => void; over: (quick: Quick | null) => void; close: (then?: () => void) => void };

export function AddButton({ fan }: { fan: RefObject<FanHandle | null> }) {
  const c = useColors();
  const view = useRef<ComponentRef<typeof View>>(null);
  const size = useRef(new Animated.Value(1)).current;
  const press = (down: boolean) =>
    Animated.spring(size, { toValue: down && !reduceMotion() ? 0.88 : 1, speed: 40, bounciness: 6, useNativeDriver: true }).start();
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
    press(false);
  };

  return (
    <View
      ref={view}
      style={styles.slot}
      accessible
      accessibilityRole="button"
      accessibilityLabel="Add transaction"
      accessibilityHint="Hold for spend or income"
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
        press(true);
        timer.current = setTimeout(() => {
          if (!touch.current.box.w) return;
          touch.current.fan = true;
          fan.current?.open(centre().x, centre().y);
        }, HOLD_MS);
      }}
      onResponderMove={(e) => {
        if (touch.current.fan) return fan.current?.over(under(e));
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
        if (!quick) return fan.current?.over(null); // lifted elsewhere: stays open to be tapped
        fan.current?.close(() => openAdd(quick));
      }}
      onResponderTerminate={() => {
        end();
        fan.current?.close();
      }}
    >
      <Animated.View style={[styles.circle, { backgroundColor: c.hero, transform: [{ scale: size }] }]}>
        <SymbolView name="plus" tintColor="#fff" size={24} weight="semibold" />
      </Animated.View>
    </View>
  );
}

/** One round choice. It swells while the finger is on it. */
function Choice({ quick, on, onPress }: { quick: Quick; on: boolean; onPress: () => void }) {
  const look = LOOK[quick];
  const [down, setDown] = useState(false);
  const size = useRef(new Animated.Value(1)).current;
  const big = on || down;
  useEffect(() => {
    Animated.spring(size, { toValue: big ? 1.15 : 1, speed: 30, bounciness: 6, useNativeDriver: true }).start();
  }, [big, size]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={look.label} onPress={onPress} onPressIn={() => setDown(true)} onPressOut={() => setDown(false)}>
      <Animated.View style={[styles.choice, { transform: [{ scale: size }] }]}>
        <View style={[styles.round, { backgroundColor: look.color }]}>
          <SymbolView name={look.icon} tintColor="#fff" size={28} weight="bold" />
        </View>
        <Text maxFontSizeMultiplier={1.3} style={styles.label}>{look.label}</Text>
      </Animated.View>
    </Pressable>
  );
}

/** Beside <Tabs>, over the whole screen. Draws nothing while closed, so it catches no touches and
 *  VoiceOver does not see it. */
export function AddFan({ ref }: { ref: Ref<FanHandle> }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null); // the centre of the +
  const [on, setOn] = useState<Quick | null>(null);
  const [leaving, setLeaving] = useState(false);
  const out = useRef(new Animated.Value(0)).current; // 0 on the +, 1 in place
  const dim = useRef(new Animated.Value(0)).current;
  const path = usePathname();

  // `then` waits for the fan to be gone: building the Add screen at the same time freezes it halfway.
  const close = (then?: () => void) => {
    setLeaving(true);
    setOn(null);
    const quickly = { toValue: 0, duration: reduceMotion() ? 0 : 130, useNativeDriver: true };
    // Stopped by a new open: that one owns the fan now.
    Animated.parallel([Animated.timing(out, quickly), Animated.timing(dim, quickly)]).start(({ finished }) => {
      if (!finished) return;
      setAt(null);
      then?.();
    });
  };
  useImperativeHandle(ref, () => ({
    open: (x, y) => {
      setAt({ x, y });
      setLeaving(false);
      if (reduceMotion()) {
        out.setValue(1);
        dim.setValue(1);
        return;
      }
      Animated.parallel([
        Animated.spring(out, { toValue: 1, friction: 8, tension: 90, useNativeDriver: true }),
        Animated.timing(dim, { toValue: 1, duration: 160, useNativeDriver: true }),
      ]).start();
    },
    over: setOn, // the same value again redraws nothing
    close,
  }));
  useEffect(() => {
    if (at) close(); // moving anywhere else closes it
  }, [path]);

  if (!at) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={leaving ? "none" : "auto"} accessibilityViewIsModal onAccessibilityEscape={() => close()}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.dim, { opacity: dim }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => close()} style={StyleSheet.absoluteFill} />
      </Animated.View>
      {fanCentres(at.x, at.y).map((b) => (
        <Animated.View
          key={b.quick}
          style={[
            styles.spot,
            {
              left: b.x - styles.spot.width / 2,
              top: b.y - FAN.size / 2,
              opacity: out.interpolate({ inputRange: [0, 0.5], outputRange: [0, 1], extrapolate: "clamp" }),
              transform: [
                { translateX: out.interpolate({ inputRange: [0, 1], outputRange: [at.x - b.x, 0] }) },
                { translateY: out.interpolate({ inputRange: [0, 1], outputRange: [at.y - b.y, 0] }) },
                { scale: out.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) },
              ],
            },
          ]}
        >
          <Choice
            quick={b.quick}
            on={on === b.quick}
            onPress={() => close(() => openAdd(b.quick))}
          />
        </Animated.View>
      ))}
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
