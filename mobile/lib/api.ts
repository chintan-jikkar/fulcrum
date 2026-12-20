// Talking to the Python API from the phone.
//
// The types come from the same generated schema the web app uses (`packages/api-client`), so a
// renamed field in Python fails `npx tsc --noEmit` here instead of crashing on the phone.
// Every money figure arrives already formatted (`Money.display`): the app never does money math.
import type { components } from "../../packages/api-client/schema";

export type Schemas = components["schemas"];
export type Account = Schemas["AccountOut"];
export type Summary = Schemas["Summary"];
export type Brand = Schemas["BrandOut"];

// The simulator reaches the Mac's own API at localhost. A real phone needs the deployed API:
// set EXPO_PUBLIC_API_URL when that exists (O-2).
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) throw new Error(`The API answered ${res.status} for ${path}.`);
  return (await res.json()) as T;
}

export type Overview = { summary: Summary; accounts: Account[] };

/** What the Overview tab shows, fetched together so the figures agree with each other. */
export async function loadOverview(): Promise<Overview> {
  const [summary, accounts] = await Promise.all([
    get<Summary>("/summary"),
    get<Account[]>("/accounts"),
  ]);
  return { summary, accounts };
}

export const logoUrl = (brand: Brand, dark: boolean) =>
  `${API_URL}/brands/${brand.key}/logo${dark ? "?theme=dark" : ""}`;
