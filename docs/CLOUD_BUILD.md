# Building the iPhone app in Expo's cloud

Prepared 2026-12-25 (D-110). Nothing has been uploaded or built yet. Expo's Macs do the build, so this Mac needs no 20 GB of free space.
All commands run in `mobile/`, with Node 22 first on PATH.

## What is sent

Only `mobile/` and `packages/`: 108 files, 1.2 MB. `/.easignore` is an allow-list and replaces every `.gitignore` for this. The server code, docs,
screenshots, `.env` files and signing files are never sent. Expo says it deletes the upload after the build. The free plan has up to 15 iOS builds,
low priority (90 minutes or more of waiting at busy times) and 45 minutes a build (expo.dev/pricing, read 2026-12-25).

## Step 1: a build for the simulator (free Expo account only)

It checks what Expo Go cannot: the real icon, permission texts, and a link or reminder that opens the app from closed.

1. Owner: create an account at expo.dev, then `npx eas-cli@latest login` and type the password yourself.
2. `npx eas-cli@latest init` links the project. If it prints a project id to add by hand, put it in `app.json` under `extra.eas.projectId`. It is not a secret.
3. `npx eas-cli@latest build:inspect --platform ios --stage archive --output /tmp/fulcrum-upload` shows what would be sent. Nothing is built.
4. `npx eas-cli@latest build --platform ios --profile simulator`, then `npx eas-cli@latest build:run --platform ios` to install it.
5. Start the API and `npx expo start` as usual: this build loads its code from this Mac.

## Step 2: a build for your own iPhone

Needs all of these first:

- [ ] The app's final name and bundle id. `com.example.fulcrum` in `app.json` is a placeholder, and an id is hard to change once registered.
- [ ] Apple Developer Program membership (paid). Expo asks for your Apple sign-in to make the signing files; type it yourself.
- [ ] The API on the internet with https, and the sign-in provider (O-1, O-2).
- [ ] The addresses set for the `preview` environment:

```
npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://YOUR-API --environment preview --visibility plaintext
npx eas-cli@latest env:set --name EXPO_PUBLIC_AUTH_URL --value https://YOUR-PROJECT.supabase.co --environment preview --visibility plaintext
npx eas-cli@latest env:set --name EXPO_PUBLIC_AUTH_KEY --value YOUR-PUBLISHABLE-KEY --environment preview --visibility plaintext
```

Only the publishable key. Everything named `EXPO_PUBLIC_` can be read by anyone who has the app; the app refuses a secret key.
`EXPO_PUBLIC_PRIVACY_URL` and `EXPO_PUBLIC_SUPPORT_URL` go the same way once those pages are online.

Then `npx eas-cli@latest device:create` registers the iPhone, and `npx eas-cli@latest build --platform ios --profile preview` makes the build and a link
to install it. Expo says a new Apple membership can take 24 to 72 hours before a new iPhone can install.

## Checked and not checked

Checked in a clean copy of exactly the files that would be sent: `npm ci`, type check, the iOS bundle, and the generated Xcode project (permission
texts, `fulcrum` link, no plain http). Not checked: compiling, signing, or anything that needs an Expo or Apple account.
