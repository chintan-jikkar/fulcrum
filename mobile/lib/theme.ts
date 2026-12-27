// Colours for light and dark mode: the phone's setting, or the one picked in Profile › Appearance.
// Based on the web app's default "Parity" theme (web/src/theme.ts), darkened where text needs it.
import { File, Paths } from "expo-file-system";
import { Appearance, useColorScheme } from "react-native";

export type Look = "auto" | "light" | "dark";
export const LOOKS: [Look, string][] = [["auto", "Automatic"], ["light", "Light"], ["dark", "Dark"]];
// The choice lives in a tiny file on the phone, so it survives restarts.
const saved = new File(Paths.document, "appearance.txt");

export function getLook(): Look {
  try {
    const v = saved.exists ? saved.textSync() : "";
    return v === "light" || v === "dark" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function setLook(look: Look, save = true) {
  Appearance.setColorScheme(look === "auto" ? "unspecified" : look);
  if (!save) return;
  try {
    if (!saved.exists) saved.create();
    saved.writeSync(look);
  } catch {
    // Not saved: the choice still applies until the app closes.
  }
}

setLook(getLook(), false); // apply the saved choice as the app starts

const tint = { a: "#6f7cf2", b: "#1dc4a0" };
// `hero` is one deep tint for both modes, used behind white text (net worth card, filled
// buttons, picked chips). `a` is for accent-coloured text and icons.
const hero = "#5b67e0";

const light = {
  bg: "#f2f3f8",
  card: "#ffffff",
  text: "#0b1020",
  muted: "#5f6578",
  line: "#e4e6ee",
  in: "#0f7551",
  out: "#c0392b",
  warn: "#a85410",
  hero,
  // The net worth card below zero, and after a big rise (D-116): a light tint with dark ink.
  redTint: "#fbe1de",
  redInk: "#9c2b20",
  greenTint: "#d9f2e6",
  greenInk: "#0c5e41",
  ...tint,
  a: "#4f5ad1", // darker than the dark-mode accent so link text is readable on white
};

const dark: typeof light = {
  bg: "#0b0d14",
  card: "#171a24",
  text: "#f3f4f8",
  muted: "#9198ad",
  line: "#262a37",
  in: "#3ccf91",
  out: "#ff6b5b",
  warn: "#ffa45c",
  hero,
  redTint: "#3d1f20",
  redInk: "#ff9a8f",
  greenTint: "#14352a",
  greenInk: "#5fdba6",
  a: "#8b97ff",
  b: tint.b,
};

export type Colors = typeof light;

export function useColors(): Colors & { dark: boolean } {
  const isDark = useColorScheme() === "dark";
  return { ...(isDark ? dark : light), dark: isDark };
}
