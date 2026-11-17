// The shell: navigation, the four screens, and the two sheets for adding things.
import { type ReactNode, useCallback, useEffect, useState } from "react";

import { AccountPage } from "./AccountPage";
import { Activity, type Filter } from "./Activity";
import { AddAccount, type Kind } from "./AddAccount";
import { AddTransaction, type Preset } from "./AddTransaction";
import { type Book, loadBook, post, type Rule, type Txn } from "./api";
import { EditTransaction } from "./EditTransaction";
import { Friends } from "./Friends";
import { Overview } from "./Overview";
import { Settings } from "./Settings";
import { SplitBill } from "./SplitBill";
import { RuleSheet } from "./Subscriptions";

type Tab = "overview" | "activity" | "friends" | "settings";
// Tab icons as small line drawings on one 24px grid, so all four come out the same size and
// weight (text glyphs like ◎ ≡ ☺ ⚙ each render at a different size depending on the font).
const ICONS: Record<Tab, ReactNode> = {
  overview: (
    <>
      <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
    </>
  ),
  activity: <path d="M4 6h16M4 12h16M4 18h10" />,
  friends: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
      <circle cx="17" cy="9" r="2.6" />
      <path d="M17.5 14.6c2.2.3 3.6 1.9 4 4.4" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8" />
    </>
  ),
};

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "activity", label: "Activity" },
  { id: "friends", label: "Friends" },
  { id: "settings", label: "Settings" },
];

/** The account id in "#/account/<id>", or null on the tab screens. */
const accountInHash = () => /^#\/account\/([\w-]+)$/.exec(window.location.hash)?.[1] ?? null;

export function App() {
  // useState gives a component memory. Calling the setter redraws the component.
  const [tab, setTab] = useState<Tab>("overview");
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null means the sheet is closed; an object (even empty) means open, maybe pre-filled.
  const [adding, setAdding] = useState<Preset | null>(null);
  // null: closed; otherwise the kind of account the sheet opens as.
  const [addingAccount, setAddingAccount] = useState<Kind | null>(null);
  const [filter, setFilter] = useState<Filter>(null);
  const [splitting, setSplitting] = useState(false);
  const [editing, setEditing] = useState<Txn | null>(null); // the transaction being edited
  // null: closed; "new": add a subscription; a rule: edit (or cancel) that one.
  const [rule, setRule] = useState<Rule | "new" | null>(null);
  // An account page is a link (#/account/<id>), so the browser's Back button and "open in new
  // tab" both work. The hash is the single source of truth; this state just follows it.
  const [accountId, setAccountId] = useState(accountInHash);
  useEffect(() => {
    const follow = () => {
      setAccountId(accountInHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  const openTab = (id: Tab) => {
    if (window.location.hash) window.location.hash = ""; // leave an account page
    setTab(id);
  };

  // Every figure comes from the server, so after any change the whole book is fetched again
  // rather than patched up here. useCallback keeps `reload` the same function between redraws.
  const reload = useCallback(() => {
    loadBook()
      .then((b) => {
        setBook(b);
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  // An effect with [reload] as its dependency list runs once, when the app first appears.
  useEffect(reload, [reload]);

  const voidTxn = async (id: string) => {
    if (!window.confirm("Void this transaction? It stays in history but a void cannot be undone."))
      return;
    try {
      await post(`/transactions/${id}/void`);
    } catch (e) {
      window.alert((e as Error).message);
    }
    reload();
  };

  return (
    <div className="app">
      <nav className="nav glass">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Parity
        </div>
        {TABS.map((t) => (
          <button
            key={t.id}
            className={tab === t.id && !accountId ? "nav-item active" : "nav-item"}
            aria-current={tab === t.id && !accountId ? "page" : undefined}
            onClick={() => openTab(t.id)}
          >
            <svg className="nav-glyph" viewBox="0 0 24 24" aria-hidden="true">
              {ICONS[t.id]}
            </svg>
            {t.label}
          </button>
        ))}
      </nav>

      <main className="main">
        {error && (
          <div className="banner glass">
            {error} <button onClick={reload}>Retry</button>
          </div>
        )}
        {!book && !error && <p className="muted">Loading…</p>}
        {book && accountId && (
          <AccountPage
            key={accountId}
            book={book}
            id={accountId}
            onChanged={reload}
            onVoid={voidTxn}
            onEdit={setEditing}
            onAdd={setAdding}
          />
        )}
        {book && !accountId && tab === "overview" && (
          <Overview
            book={book}
            onAddAccount={setAddingAccount}
            onRule={setRule}
            onChanged={reload}
            onShow={(f) => {
              setFilter(f);
              setTab("activity");
            }}
          />
        )}
        {book && !accountId && tab === "activity" && (
          <>
            <h1>Activity</h1>
            <Activity
              rows={book.transactions}
              today={book.summary.as_of}
              onVoid={voidTxn}
              onEdit={setEditing}
              summary={book.summary}
              filter={filter}
              setFilter={setFilter}
            />
          </>
        )}
        {book && !accountId && tab === "friends" && (
          <Friends book={book} onAdd={setAdding} onSplit={() => setSplitting(true)} />
        )}
        {book && !accountId && tab === "settings" && (
          <Settings book={book} onChanged={reload} onAddAccount={setAddingAccount} />
        )}
      </main>

      {book && (
        <button className="fab" onClick={() => setAdding({})} aria-label="Add transaction">
          +
        </button>
      )}
      {book && adding && (
        <AddTransaction
          book={book}
          preset={adding}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdding(null);
            reload();
          }}
        />
      )}
      {book && addingAccount && (
        <AddAccount
          today={book.summary.as_of}
          kind={addingAccount}
          banks={book.accounts.filter((a) => a.is_active && a.subtype === "bank")}
          issuers={book.issuers}
          onClose={() => setAddingAccount(null)}
          onDone={() => {
            setAddingAccount(null);
            reload();
          }}
        />
      )}
      {book && editing && (
        <EditTransaction
          key={editing.id}
          book={book}
          txn={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            reload();
          }}
          onReenter={(preset) => {
            setEditing(null);
            reload();
            setAdding(preset); // the add sheet opens already filled in
          }}
        />
      )}
      {book && splitting && (
        <SplitBill
          book={book}
          onClose={() => setSplitting(false)}
          onDone={() => {
            setSplitting(false);
            reload();
          }}
        />
      )}
      {book && rule && (
        <RuleSheet
          key={rule === "new" ? "new" : rule.id}
          book={book}
          rule={rule === "new" ? undefined : rule}
          onClose={() => setRule(null)}
          onDone={() => {
            setRule(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
