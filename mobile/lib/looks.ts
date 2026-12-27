// A category's icon and colour. The keys are ICONS in backend/app/services/categories.py;
// each is drawn here with an SF Symbol.
import type { SymbolViewProps } from "expo-symbols";

type Symbol = SymbolViewProps["name"];

export const ICONS: Record<string, Symbol> = {
  bag: "bag.fill",
  bank: "building.columns.fill",
  beauty: "sparkles",
  bike: "bicycle",
  book: "book.fill",
  bus: "bus.fill",
  cafe: "cup.and.saucer.fill",
  car: "car.fill",
  cart: "cart.fill",
  clothes: "tshirt.fill",
  drink: "wineglass.fill",
  education: "graduationcap.fill",
  food: "fork.knife",
  fuel: "fuelpump.fill",
  fun: "gamecontroller.fill",
  gift: "gift.fill",
  gym: "dumbbell.fill",
  health: "cross.case.fill",
  home: "house.fill",
  money: "dollarsign.circle.fill",
  music: "music.note",
  other: "ellipsis.circle.fill",
  pet: "pawprint.fill",
  phone: "iphone",
  plane: "airplane",
  repair: "wrench.and.screwdriver.fill",
  subscription: "repeat",
  train: "tram.fill",
  utilities: "bolt.fill",
  work: "briefcase.fill",
};
/** For a key this build doesn't know, and for a category with a colour but no icon. */
export const FALLBACK_ICON: Symbol = "tag.fill";

// Mid-tones: seen on both the light and the dark background, with a white drawing on top.
export const COLORS: [string, string][] = [
  ["#d64545", "Red"],
  ["#c8651b", "Orange"],
  ["#a97a00", "Gold"],
  ["#3d8b40", "Green"],
  ["#0f8a7e", "Teal"],
  ["#2f7fd1", "Blue"],
  ["#5b67e0", "Indigo"],
  ["#8a56d6", "Purple"],
  ["#c94684", "Pink"],
  ["#6b7280", "Grey"],
];
export const colorName = (hex: string) => COLORS.find(([h]) => h === hex)?.[1] ?? "Custom colour";

/** Black or white, whichever shows on `hex`: a colour set elsewhere may be a pale one. */
export function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return r * 299 + g * 587 + b * 114 > 160_000 ? "#000" : "#fff";
}
