// The transaction list, grouped by day, with a search box and brand / category filters.
// Also used on the Friends screen, without the filters.
import { useState } from "react";

import type { Summary, Txn } from "./api";
import { dayLabel } from "./dates";
import { LABELS } from "./templates";
import { MiniCard } from "./cards";
import { BrandTile } from "./ui";

/** What the list is narrowed to. Set from the chips here or from a click on the Overview. */
export type Filter = { kind: "brand"; key: string } | { kind: "category"; id: string } | null;

/** "Harbor Checking → Wallet", leaving out the two outside accounts the user never sees. */
function route(txn: Txn): string {
  const shown = txn.legs.filter((l) => l.subtype !== "world" && l.subtype !== "opening");
  // The leg with the negative amount is where the money came from.
  const from = shown.find((l) => l.amount.minor < 0);
  const to = shown.find((l) => l.amount.minor > 0);
  return [from?.account_name, to?.account_name].filter(Boolean).join(" → ");
}

function Row(props: { txn: Txn; onVoid: (id: string) => void; onEdit?: (txn: Txn) => void }) {
  const { txn } = props;
  const { label, glyph } = LABELS[txn.template];
  const voided = txn.voided_at !== null;
  // net is the change in net worth. Zero means money only moved between your own accounts.
  const tone = txn.net.minor > 0 ? "pos" : txn.net.minor < 0 ? "neg" : "";
  const amount =
    txn.net.minor > 0
      ? `+${txn.net.display}`
      : txn.net.minor < 0
        ? txn.net.display
        : txn.amount.display;
  const details = [route(txn), txn.category?.name, txn.method?.replace("_", " ")].filter(Boolean);
  // The card that paid, if it has a design: its swatch makes the row recognisable at a glance.
  const card = txn.legs.find((l) => l.card_design);

  return (
    <li className={voided ? "row voided" : "row"}>
      <BrandTile
        brand={txn.brand}
        fallback={
          <span className={`glyph t-${txn.template}`} aria-hidden="true">
            {glyph}
          </span>
        }
      />
      <div className="row-main">
        <span className="row-title">
          {txn.memo || label}
          {voided && <span className="tag">void</span>}
        </span>
        <span className="muted small row-sub">
          {card?.card_design && <MiniCard design={card.card_design} title={card.account_name} />}
          {txn.memo ? `${label} · ` : ""}
          {details.join(" · ")}
        </span>
      </div>
      <span className={`num ${voided ? "" : tone}`}>{amount}</span>
      {!voided &&
        (props.onEdit ? (
          <button className="row-action" onClick={() => props.onEdit?.(txn)}>
            Edit
          </button>
        ) : (
          <button
            className="row-action"
            onClick={() => props.onVoid(txn.id)}
            title="Void this transaction"
          >
            Void
          </button>
        ))}
    </li>
  );
}

/** One string per filter, so two filters compare with ===. */
const filterId = (f: Filter) => (!f ? "" : f.kind === "brand" ? `b:${f.key}` : `c:${f.id}`);

function matches(txn: Txn, filter: Filter, query: string): boolean {
  if (filter?.kind === "brand" && txn.brand?.key !== filter.key) return false;
  if (filter?.kind === "category" && txn.category?.id !== filter.id) return false;
  if (!query) return true;
  const haystack = [txn.memo, txn.category?.name, txn.brand?.name, LABELS[txn.template].label]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query.toLowerCase());
}

/** How many chips show while the filters are folded away. */
const FOLDED = 6;

/** Keys ranked: this month's biggest spend first (the server's order, largest first), then
 *  the rest by how many rows they appear on. Counting rows is not money math (§6). */
function rank(keys: string[], biggest: string[], count: Map<string, number>): string[] {
  const at = (k: string) => (biggest.includes(k) ? biggest.indexOf(k) : Infinity);
  return [...keys].sort((x, y) => at(x) - at(y) || (count.get(y) ?? 0) - (count.get(x) ?? 0));
}

/** The chips and this month's figure for the picked one. Totals come from the server summary. */
function Filters(props: {
  rows: Txn[];
  summary: Summary;
  filter: Filter;
  setFilter: (f: Filter) => void;
}) {
  const { filter, setFilter, summary } = props;
  const [open, setOpen] = useState(false);
  // Every brand and category in the list, each once, with how many live rows it is on.
  const brands = new Map<string, NonNullable<Txn["brand"]>>();
  const categories = new Map<string, string>();
  const count = new Map<string, number>();
  for (const t of props.rows) {
    if (t.voided_at) continue;
    if (t.brand) brands.set(t.brand.key, t.brand);
    if (t.category) categories.set(t.category.id, t.category.name);
    for (const k of [t.brand && `b:${t.brand.key}`, t.category && `c:${t.category.id}`])
      if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  // One ranked list of chips, brands and categories together: the biggest this month lead.
  const chips: NonNullable<Filter>[] = rank(
    [...[...brands.keys()].map((k) => `b:${k}`), ...[...categories.keys()].map((id) => `c:${id}`)],
    [
      ...summary.month.merchants.map((m) => `b:${m.key}`),
      ...summary.month.categories.filter((c) => c.kind === "expense").map((c) => `c:${c.id}`),
    ],
    count,
  ).map((k) =>
    k[0] === "b" ? { kind: "brand", key: k.slice(2) } : { kind: "category", id: k.slice(2) },
  );
  // Folded: the top few, plus the picked one if it is further down, so it never hides.
  const shown = open
    ? chips
    : chips.filter((f, i) => i < FOLDED || filterId(f) === filterId(filter));
  const hidden = chips.length - shown.length;
  const isOn = (f: NonNullable<Filter>) => filterId(filter) === filterId(f);
  const toggle = (f: NonNullable<Filter>) => setFilter(isOn(f) ? null : f);

  const month =
    filter?.kind === "brand"
      ? summary.month.merchants.find((m) => m.key === filter.key)
      : filter?.kind === "category"
        ? summary.month.categories.find((c) => c.id === filter.id)
        : undefined;

  return (
    <>
      <div
        className={open ? "filter-chips open" : "filter-chips"}
        role="group"
        aria-label="Filter by brand or category"
      >
        <button className={filter ? "pill" : "pill solid"} onClick={() => setFilter(null)}>
          All
        </button>
        {shown.map((f) => (
          <button
            key={filterId(f)}
            className={isOn(f) ? "pill solid" : "pill"}
            onClick={() => toggle(f)}
            aria-pressed={isOn(f)}
          >
            {f.kind === "brand" ? (
              <>
                <BrandTile brand={brands.get(f.key)!} fallback={null} />
                {brands.get(f.key)!.name}
              </>
            ) : (
              categories.get(f.id)
            )}
          </button>
        ))}
        {(hidden > 0 || open) && (
          <button className="pill more" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Fewer" : `+${hidden} more`}
          </button>
        )}
      </div>
      {filter && (
        <p className="muted small filter-note">
          This month: <span className="num">{month ? month.total.display : "nothing yet"}</span>
          {month &&
            "count" in month &&
            ` across ${month.count} transaction${month.count === 1 ? "" : "s"}`}
        </p>
      )}
    </>
  );
}

export function Activity(props: {
  rows: Txn[];
  today: string;
  onVoid: (id: string) => void;
  onEdit?: (txn: Txn) => void; // shows Edit (which can also void) instead of Void
  // Given on the Activity screen; the Friends screen leaves these out and gets a plain list.
  summary?: Summary;
  filter?: Filter;
  setFilter?: (f: Filter) => void;
}) {
  const [query, setQuery] = useState("");
  const filter = props.filter ?? null;
  const rows = props.rows.filter((t) => matches(t, filter, query));

  // The rows arrive newest first, so one pass collects them into days in order.
  const days: { day: string; rows: Txn[] }[] = [];
  for (const row of rows) {
    const last = days[days.length - 1];
    if (last && last.day === row.occurred_on) last.rows.push(row);
    else days.push({ day: row.occurred_on, rows: [row] });
  }

  return (
    <>
      {props.summary && props.setFilter && (
        <>
          <input
            className="search"
            type="search"
            placeholder="Search memo, brand or category"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search transactions"
          />
          <Filters
            rows={props.rows}
            summary={props.summary}
            filter={filter}
            setFilter={props.setFilter}
          />
        </>
      )}
      {rows.length === 0 && (
        <p className="muted">{props.rows.length ? "Nothing matches." : "No transactions yet."}</p>
      )}
      <div className="days">
        {days.map(({ day, rows }) => (
          <section key={day}>
            <h3 className="day">{dayLabel(day, props.today)}</h3>
            <ul className="rows glass">
              {rows.map((t) => (
                <Row key={t.id} txn={t} onVoid={props.onVoid} onEdit={props.onEdit} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
