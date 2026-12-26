// Small movements that respect the phone's Reduce Motion setting.
import { AccessibilityInfo, LayoutAnimation } from "react-native";

let still = false;
AccessibilityInfo.isReduceMotionEnabled().then((on) => (still = on), () => {});
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => (still = on));

export const reduceMotion = () => still;

/** Call just before a state change that adds or removes part of a screen, so the rest glides. */
export function easeLayout() {
  if (!still) LayoutAnimation.configureNext(LayoutAnimation.create(220, "easeInEaseOut", "opacity"));
}
