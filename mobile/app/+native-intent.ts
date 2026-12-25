import { packTap } from "@/lib/walletTap";

/** The router calls this with every link from outside before it reads it. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return packTap(path);
}
