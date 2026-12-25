# Wallet screenshots and tap-to-pay: study (N8)

Written 2026-12-24 from Apple's and Expo's current pages (links below). Nothing native was built. Decision for the owner: D-102.

## Short answer

- **Tap-to-pay purchases from Wallet: not possible for most cards.** In the US, FinanceKit gives an app only Apple Card, Apple Cash and
  Apple Savings [1]. Apple's pages list no other US bank or card. A Chase or Amex card in Wallet is not covered.
- **Wallet screenshots: possible, on the phone, with no outside service.** Vision reads text in a picture on the device [3].
- **Recommendation:** build neither for the first release. CSV and PDF import (N6, N7) covers every bank. After the first native build, add
  screenshots; ask for FinanceKit only if you use Apple Card or Apple Cash and enrol as an organisation.

## FinanceKit (automatic, but narrow)

| Question | What Apple says |
|---|---|
| Which accounts | US: Apple Card (not Family participants), Apple Cash (not Family children), Savings, from iOS 17.4. UK: a list of named banks through open banking, from iOS 18.4 [1] |
| Permission from Apple | An entitlement, requested by the Account Holder, granted per bundle id [1][2] |
| Who can get it | The framework page asks for an **organisation-level** developer account [2]. The request page does not mention individuals. Treat an individual account as not eligible until Apple says otherwise |
| What the app must be | In the Finance category, on the App Store for iPhone in the US or UK, with money-management tools such as budgets or net worth [1]. Parity has these |
| User's side | Asks for consent; the app needs an `NSFinancialDataUsageDescription` text [2] |
| Not stated | Whether the ready-made transaction picker also needs the entitlement; whether any of it works in the simulator |

**This touches an open choice.** R2 in `APP_STORE.md` asks whether to enrol as an individual or an organisation. FinanceKit is one more reason
for an organisation, but only if you use Apple's own card or cash account.

## Screenshots (manual, but any card)

- Text recognition runs on the device: iOS 13 with the older request, iOS 18 with the newer one [3][4]. Reading tables as tables needs iOS 26 [5].
- It returns lines of text and where they are, not transactions. Our code still has to pair a shop, a date and an amount. Wallet writes recent
  dates as "Yesterday" or a weekday, so the user must confirm the date.
- The picture stays on the phone. Only the rows read from it would be sent, into the same staging, duplicate check and confirm step as
  a statement. That needs one more API entry point that accepts rows instead of a file.
- It needs a small Swift module, so a development build. Expo describes a development build as the way to use any native library [6]; that is
  the same native build the launch already waits for.

## Notifications and Shortcuts (added 2026-12-25, owner's question)

- **Reading Wallet's notifications: not possible.** iOS gives an app no way to read another app's notifications.
- **Shortcuts: possible, for any card in Wallet.** iPhone's Shortcuts app has a personal automation that runs when a chosen card is
  tapped to pay, and passes on the card, merchant and amount [7]. It can open this app's Add page already filled in. The user sets
  it up once on their phone; an app cannot do that for them.
- **Limits people report** [8][9]: it sometimes times out or arrives with an empty merchant or a zero amount, and it can run for a declined
  payment. So it must only ever prepare an entry that the user checks and saves; it must never save by itself.
- **Built 2026-12-25 (D-109):** the link, the filled-in add sheet and the setup steps (Profile, Wallet taps). It needs an installed build; Expo Go does
  not pass a link to an app that was closed. Later, a small Swift "App Intent" could keep taps in a list to confirm, without opening the
  app at each payment.
- These sources are user guides and developer forums, not Apple's own guide. Not tried: it needs a real iPhone with a card in Wallet.

## If the owner wants it: order of work

1. First native build (needs the Apple account; already on the launch list).
2. Screenshot reader: Swift module over Vision, `POST /imports` with rows, tests on made-up pictures.
3. FinanceKit: only with an organisation account and Apple Card or Cash. Amend `CLAUDE.md` section 14, assumption 3 first (D-073).

## Sources, read 2026-12-24

1. https://developer.apple.com/financekit/
2. https://developer.apple.com/documentation/financekit and https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.financekit
3. https://developer.apple.com/documentation/vision/recognizing-text-in-images
4. https://developer.apple.com/documentation/vision/vnrecognizetextrequest and https://developer.apple.com/documentation/vision/recognizetextrequest
5. https://developer.apple.com/documentation/vision/recognizedocumentsrequest
6. https://docs.expo.dev/develop/development-builds/introduction/
7. https://discussions.apple.com/thread/256252606 and https://help.travel-spend.com/shortcuts--automation/ignQHsp85RQDsig2QwVcdX/set-up-apple-pay-automation/7tL8XfjBceg4D7mQeiSK2V
8. https://developer.apple.com/forums/thread/765516
9. https://developer.apple.com/forums/thread/797233

Not read: Apple's FinanceKit FAQ. Not tested: anything on a phone.
