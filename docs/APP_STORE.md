# Fulcrum: App Store readiness

Checked against Apple's live pages on **2026-12-23** (App Review Guidelines last updated 2026-10-16). Rules are paraphrased. Re-read the linked page before submitting. This is engineering research, not legal advice.

Status words: **met**, **being built** (LAUNCH_PLAN queue), **gap** (nobody has it yet), **owner** (decision or action only the owner can take).

## 1. Requirements

| Rule | What it means here | Status | Source |
|---|---|---|---|
| 1.5 developer information | App and support page give an easy, current way to make contact | gap: contact email and hosting for `docs/legal/support.html` | [G] |
| 1.6 data security | Protect what we collect: verified sign-in, TLS, tenant isolation, Keychain | being built (A1, A3, B1) | [G] |
| 2.1(a) completeness | Final build, real backend that stays up during review, working URLs, demo account | gap: nothing is deployed; no demo account | [G] |
| 2.3, 2.3.3 accurate metadata | Listing and screenshots show only what the build does, in use (not just splash or sign-in) | owner, at submission | [G] |
| 2.3.7 name and keywords | Unique name, 30 characters; no other apps' names or trademarks in keywords | **gap: see risk R1** | [G] |
| 3.1 / 3.1.1 payments | Nothing is sold or unlocked, so no in-app purchase | met | [G] |
| 3.2.1(viii) money management | Lists money-management apps as ones the providing financial institution should submit, with licences | owner: see R2 | [G] |
| 3.2.2(v) no arbitrary restrictions | Do not limit who may use a public app arbitrarily | owner: see R3 | [G] |
| 4.2 minimum functionality | Must be more than a wrapped website, with lasting use | met (native ledger, friends, cards, reminders) | [G] |
| 4.8 login services | Only applies if a third-party or social login is offered. Codes by text or email alone need no Sign in with Apple. Adding Google etc. triggers it | met: codes by text or email only | [G] |
| 5.1.1(i) privacy policy | Link in App Store Connect **and** inside the app; says what, how, why, third parties, retention, deletion, withdrawal of consent | draft written, in-app link built; gap: hosting, and its address in the build | [G] |
| 5.1.1(ii)-(iv) permission and minimisation | Clear purpose strings; use the system contact picker, no full-address-book access; app works if refused | being built (B1) | [G], [PICK] |
| 5.1.1(v) account deletion | Start deletion in the app; delete the account and its data, not just deactivate; no email or phone step | being built (A2, B2). Must also delete the auth provider's user | [G], [DEL] |
| 5.1.1(ix) regulated fields | Banking, financial services and apps needing sensitive data should come from a legal entity | owner: see R2 | [G] |
| 5.1.2 data use and sharing | Disclose third parties, get permission; no tracking; never build a contact database or message contacts unasked | met: no ads, analytics or tracking in code | [G] |
| 5.2 intellectual property | Only content and marks we have rights to | **gap: see R4, R6** | [G] |
| Account deletion details | Easy to find in account settings; say how long it takes; confirm when done | being built | [DEL] |
| Privacy label | Answers in App Store Connect, matching the app and any SDK | section 3 below | [PRIV] |
| Privacy manifest and required-reason APIs | Uploads without declared reasons are not accepted. Static Expo pods are not always parsed, so declare their reasons in `ios.privacyManifests` | declared in `mobile/app.json`; check in a native build | [API], [MAN], [EXPO] |
| Minimum SDK | Now: Xcode 26 and the iOS 26 SDK or later. **From April 2027: iOS 27 SDK and a minimum target of iOS 15** | check the build image at B5 | [UP], [SUB] |
| Screenshots | 1 to 10 each: iPhone with Dynamic Island (medium) 1179x2556 or 1206x2622; iPad 13" 2064x2752 or 2048x2732 because `supportsTablet` is true. PNG or JPEG, no alpha | iPhone set done (`docs/store/`); iPad set waits on the owner's choice about `supportsTablet` | [SHOT] |
| Age rating | Questionnaire must be answered | section 4 | [AGE], [UP] |
| Export compliance | Only Apple's built-in HTTPS and Keychain encryption is exempt from documentation: set `ITSAppUsesNonExemptEncryption` to false. Revisit if any own or bundled cryptography is added. A year-end US self-classification report may still apply; French import rules are separate | set in `mobile/app.json`; owner confirms | [ENC], [EXP] |
| EU DSA trader status | Every developer declares trader or non-trader. A trader's address (or P.O. box), phone and email are shown on EU product pages. Apps without status are removed in the EU | owner | [DSA], [UP] |
| Accessibility labels | Apple lists accessibility support among submission items | being built (B4); declare only what was tested. Whether mandatory: not confirmed | [SUB] |
| Licence / terms page | **Not required.** Apple's standard EULA applies unless a custom one is supplied. No terms page was written | met | [EULA] |
| App icon | `mobile/assets/images/icon.png` is a stand-in, no longer the Expo template | gap: final icon from the owner | repo |
| Bundle identifier | `mobile/app.json` has the placeholder `com.example.fulcrum` | gap: owner picks the real one | repo |

## 2. Rejection risks, ranked

**R1. The name "Parity" (likely, and cheap to fix now).** A US App Store search on 2026-12-23 showed two Finance apps already using it: [Parity: Couple Expense Tracker](https://apps.apple.com/us/app/parity-couple-expense-tracker/id6757343313) and [Parity by ZA](https://apps.apple.com/us/app/parity-by-za/id6757743108), a personal budgeting planner. Others include Polkadot Vault (Parity Signer), MarketParity and several "Parity ..." apps elsewhere. A name can be used by one app per localisation [NAME]; whether the bare word "Parity" is free is only known when the app record is created. Even a suffixed name risks a confusion or copycat complaint (4.1, 5.2.1). US trademark indexes also show PARITY registrations in software (for example [a bond bidding tool](https://trademarks.justia.com/762/62/parity-76262267.html)) and other PARITY marks whose scope was not checked. **Nothing here clears a trademark**; only a proper search (ideally by a trademark lawyer) can. Advice: pick a distinctive name before the record, bundle id, domain and screenshots are made. **Update 2026-12-25 (D-111):** the owner chose "Fulcrum". A US search that day showed about 20 apps with the word in their name; one is in Finance ("Fulcrum Mobile", Fulcrum Equity Management). The store name must be unique, so it needs more words, and a trademark check is still open.

**R2. An individual submitting a finance app.** 5.1.1(ix) and 3.2.1(viii) point at companies that *provide* financial services. Fulcrum provides none: no bank link, no money movement, trading, lending or advice; the user types their own records. Ordinary expense trackers are a different thing from a financial service, so an individual **can submit, but acceptance is not guaranteed**: a reviewer may read "money management" broadly, and a card vault adds the "sensitive information" angle. Advice: submit as an individual with review notes saying plainly what the app does not do; keep listing words to "tracker" and "records", never "bank", "wallet", "pay" or "advisor". If rejected under this rule, the fix is a legal entity (LLC or similar) with a D-U-N-S number and website, then ask Apple to convert the membership [ENR].

**R3. Invitation-only sign-up versus a public listing.** `CLAUDE.md` section 7 (LOCKED) closes sign-up by default.

| Route | Good | Bad |
|---|---|---|
| Public listing, public sign-up | Cleanest review; anyone can use it | Supersedes the LOCKED rule; you hold strangers' money records and their friends' details; abuse, support, privacy-law and DSA load |
| Public listing, closed sign-up | Keeps the rule | Visitors download an app they cannot use; likely questions under 2.1, 3.2.2(v) or "this is for a private group" |
| Unlisted app | Permanent App Store install by direct link, not searchable; suits invitation-only | Full App Review; request form; request refused for beta-like builds; anyone with the link can download, so sign-up stays closed [UNL]. Apple's example audiences are organisations, so a friends app may be declined |
| TestFlight only | Up to 100 internal and 10,000 external testers; lightest review | Builds expire after 90 days; not an App Store launch [TF] |

**Recommendation: TestFlight first, then unlisted.** It meets the friend gate and keeps the LOCKED rule. Say in the review notes that unlisted is intended, then file the request. Go public later only with a deliberate decision to open sign-up. Never submit a closed app without a working demo account.

**R4. Bank and merchant logos and names.** The server fetches real logos from Logo.dev. Logo.dev does not license the trademarks (D-067). Naming a user's own bank to identify it is ordinary use, but 5.2.1 rejections for third-party marks happen and banks may object. Apple's own logo (`apple`, `applecard` in `backend/app/logos.py`) is the worst case. Advice: ship v1 with the lettered colour tiles (leave `LOGO_DEV_SECRET_KEY` unset), or at least drop the two Apple entries; never show third-party logos or real bank names in screenshots, icon or keywords. If logos stay and Fulcrum counts as commercial on Logo.dev's free plan (owned by an organisation, or earning money), add "Logos provided by Logo.dev" to the site or listing [LOGO].

**R5. Card numbers on the device.** The design (D-071, D-073) keeps the number only on the phone. It is allowed by no specific rule and forbidden by none found, but it makes the app hold sensitive data (R2) and a reviewer may ask why. Device-only storage is not "collection" for the privacy label [PRIV]. Required in code: never a security code; this-device-only Keychain accessibility with passcode or biometric gate (so it is not in backups or synced); wipe on sign-out and account deletion (Keychain items can outlive an app uninstall, so also wipe on first launch of a fresh install); never log or send; mask by default; clear the clipboard. Advice: consider leaving the vault out of the first submission and adding it in an update.

**R6. Unfinished-looking build (2.1).** Still open: a stand-in icon and no hosted API. The "coming next" placeholders are gone. Apple says over 40% of unresolved review issues are under 2.1 [REV].

**R7. Deletion not fully deleting.** The auth provider user must be removed by the server, not only our rows. A friend's name and contact can now be erased on their page without deleting the account.

## 3. Privacy label answers

Assumes the build as planned: no analytics, ads, crash SDK or tracking. **Tracking: No.** Every type below: **linked to the user**, purpose **App Functionality** only.

| Apple type | Collected | What it is here |
|---|---|---|
| Contact Info: Name | Yes | Display name |
| Contact Info: Email Address | Yes | Second way to sign in, at the auth provider |
| Contact Info: Phone Number, Other User Contact Info | Yes | The user's own number, for sign-in at the auth provider; and a friend's optional contact detail |
| Contacts | Yes | People the user records, including ones picked from Contacts |
| Financial Info: Other Financial Info | Yes | Balances, transactions, debts, card limits and last four digits, subscriptions, budgets, and pay (hourly rate, shifts, income) |
| Financial Info: Payment Info | No | Full card numbers stay on the device |
| Financial Info: Credit Info | No | No credit scores |
| Purchases: Purchase History | Yes (cautious reading) | Spending entries name merchants |
| Identifiers: User ID | Yes | Account id from the auth provider |
| User Content: Other User Content | Yes | Memos, account and category names |
| Device ID, Location, Health, Browsing, Search, Usage Data, Diagnostics, Sensitive Info, Photos, Audio, Messages | No | |

Statement import (added 2026-12-25) adds no type. The file is read in memory and not kept; the lines read from it are Other Financial Info, Purchase History and Other User Content, already Yes above.

Re-answer if anything is added (crash reporting, analytics, push tokens). Check the hosting and auth providers' own logging terms before submitting. The app's privacy manifest should list the same types [MAN].

## 4. Age rating answers

Parental controls: No. Age assurance: No. Unrestricted web access: No. User-generated content (broadly shared): No, entries are private. Social media: No. Messaging and chat: No. Shared location: No. Advertising: No. Every content item (profanity, horror, substances, dating, medical, wellness, sexual, violence, weapons): None. Gambling, simulated gambling, contests, loot boxes: None. Expected rating: **4+** [AGE]. The policy says the app is not meant for children under 13; do not choose the Kids category.

## 5. Listing text

Delete any line the shipped build does not do. Limits from [VER] and [APP]. Name is a placeholder until R1 is settled.

- **Name** (30): `Fulcrum: Money Ledger`
- **Subtitle** (30): `Spending, cards and IOUs`
- **Category:** Finance. Secondary: Productivity.
- **Keywords** (100 bytes): `expense,budget,tracker,spending,net worth,friends,owe,iou,split,bills,subscription,cash,manual`
- **Promotional text** (170): `Know what you have, what you owe and who owes you. Enter it yourself: no bank connection, no ads.`
- **Description** (4,000):

```
Fulcrum is a private money tracker that treats money the way it moves.

Every entry goes from one place to another, so paying off a card is not counted as spending twice, and lending a friend money does not look like a purchase.

- Cash, bank accounts and credit cards, each with its own balance
- Spending and income by categories you choose
- Who owes you and whom you owe, including split bills
- Card limits, utilisation and due dates
- Subscriptions with reminders on your iPhone
- Import a CSV or PDF bank or card statement, and check every line before it is added
- Net worth worked out from your entries
- Export your data to Excel, load a backup into a new account, or delete your account, from inside the app

No bank connections: you type in what you want to track, or import it from a statement file. Fulcrum does not move money, trade or give financial advice. No ads and no analytics.

[Include only if shipped: Card vault. Card numbers you choose to save stay in your iPhone's Keychain and are never sent to our servers.]

[Include only while sign-up is closed: An invitation is required to create an account.]
```

- **Support URL:** `[OWNER: https URL of support.html]`. **Privacy Policy URL:** `[OWNER: https URL of privacy.html]`.

### Review notes (4,000 bytes)

Credentials go only into App Store Connect's sign-in fields, never into this repo.

```
Fulcrum is a manual personal expense and IOU tracker. It does not connect to banks, hold or move money, trade, lend, or give financial advice. There is nothing to buy, no ads and no analytics.

Statement import: a bank or card account's page has Import a statement. It uses the iOS file picker (no permission needed). The file is read on our server and not kept.

Demo account: [OWNER: enter in the Sign-In Information fields; sign-in is by code, so give a test number with a fixed code set at the provider]. It is already invited and filled with fictional data. Public sign-up is closed: accounts are by invitation. We intend to request unlisted distribution.

To try: Overview shows balances and net worth. Tap + to add a spend. Friends shows who owes whom. A card's page shows limit and due date. Profile has Export and Delete account.

Contacts: the system contact picker is used to fill in one person at a time; the app never reads the address book.
[If shipped: Card vault: numbers are stored only in the iOS Keychain on this device, unlocked with Face ID or passcode, and never sent to our server. No security codes are stored.]
Notifications are local reminders only and optional.
```

### Screenshots needed

**iPhone: done.** Six at 1206x2622 in `docs/store/`, made-up data: 1 Overview, 2 Add a transaction, 3 A friend's ledger, 4 Card page, 5 Statement import, 6 Budgets. Retake them if the screens change.

**iPad 13": not taken.** It waits on the owner's choice about `supportsTablet`: dropping it removes the iPad set and iPad review. If kept, use the same order, fictional data, tiles not logos, no real names.

## 6. Owner checklist (in order)

Costs and waits are given only where Apple states them.

1. Choose a distinctive name; search the App Store, web and trademark registers (R1). Lawyer optional, cost not from Apple.
2. Decide individual or organisation (R2). Organisation needs a legal entity, D-U-N-S (free in most places), work email and website [ENR].
3. Enrol in the Apple Developer Program: **US$99 a year**, Apple Account with two-factor, legal name (shown as seller if individual). Individuals: contact Apple if no confirmation within 24 hours of purchase. Organisations: verification first, no time stated [ENR], [ENR2].
4. Decide distribution (R3; recommended TestFlight then unlisted), logos (R4) and card vault (R5).
5. Declare DSA trader status. A free hobby app with no commercial intent is unlikely to be a trader, but this is your call; declaring non-trader tells EU users consumer-law rights do not apply to you as a trader. Not offering in the EU at first is an option [DSA].
6. Choose and sign up for the auth/database host and API host; accept their data processing terms; pick a region; arrange backups (Supabase's free plan has no listed automatic backups, Pro keeps 7 days [SB]).
7. Set up a contact email; fill every `[OWNER: ...]` in `docs/legal/`; have the drafts reviewed; host them at public https URLs.
8. Create the app record, bundle id, privacy label, age rating, export answers, accessibility answers.
9. Upload a build; TestFlight (first external build gets a beta review; 90-day expiry) [TF].
10. Create the demo account with fictional data; submit. Apple says at least 50% of submissions are reviewed within 24 hours and 90% within 48 [REV].
11. If unlisted: note it in the review notes and file the request form [UNL].

**Privacy law, briefly.** CCPA binds for-profit businesses over its thresholds (over US$25M revenue as listed by the California AG, 100,000+ residents' data sold or shared, or half of revenue from selling data) [CCPA], so it very likely does not bind this app; the policy offers the same rights anyway. GDPR can apply to even a small developer who offers the app to people in the EU or UK, and may call for an appointed representative: ask a lawyer before offering it there. Other US state laws and children's laws were not surveyed.

## Sources (all accessed 2026-12-23)

- [G]: https://developer.apple.com/app-store/review/guidelines/
- [DEL]: https://developer.apple.com/support/offering-account-deletion-in-your-app/
- [PRIV]: https://developer.apple.com/app-store/app-privacy-details/
- [API]: https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api
- [MAN]: https://developer.apple.com/documentation/bundleresources/adding-a-privacy-manifest-to-your-app-or-third-party-sdk
- [EXPO]: https://docs.expo.dev/guides/apple-privacy/
- [PICK]: https://developer.apple.com/documentation/contactsui/cncontactpickerviewcontroller
- [UP]: https://developer.apple.com/news/upcoming-requirements/
- [SUB]: https://developer.apple.com/app-store/submitting/
- [REV]: https://developer.apple.com/distribute/app-review/
- [SHOT]: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
- [AGE]: https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- [ENC]: https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations
- [EXP]: https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance
- [DSA]: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements
- [ENR]: https://developer.apple.com/programs/enroll/
- [ENR2]: https://developer.apple.com/support/enrollment/
- [TF]: https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
- [UNL]: https://developer.apple.com/support/unlisted-app-distribution/
- [APP]: https://developer.apple.com/help/app-store-connect/reference/app-information/app-information
- [VER]: https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information
- [NAME]: https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app
- [EULA]: https://developer.apple.com/help/app-store-connect/manage-app-information/provide-a-custom-license-agreement
- [LOGO]: https://www.logo.dev/docs/platform/attribution
- [SB]: https://supabase.com/docs/guides/database/backups
- [CCPA]: https://oag.ca.gov/privacy/ccpa
