// Colours for light and dark mode: the phone's setting, or the one picked in Profile › Appearance.
// Tints match the web app's default "Parity" theme (web/src/theme.ts).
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
// The net worth card keeps one deep tint in both modes so its white text stays readable.
const hero = "#5b67e0";

const light = {
  bg: "#f2f3f8",
  card: "#ffffff",
  text: "#0b1020",
  muted: "#6b7185",
  line: "#e4e6ee",
  in: "#12895f",
  out: "#d4412f",
  warn: "#e0782f",
  hero,
  ...tint,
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
  a: "#8b97ff",
  b: tint.b,
};

export type Colors = typeof light;

export function useColors(): Colors & { dark: boolean } {
  const isDark = useColorScheme() === "dark";
  return { ...(isDark ? dark : light), dark: isDark };
}
