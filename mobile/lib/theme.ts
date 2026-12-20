// Colours for light and dark mode, following the phone's setting.
// Tints match the web app's default "Parity" theme (web/src/theme.ts).
import { useColorScheme } from "react-native";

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
