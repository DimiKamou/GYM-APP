# PowerHouse on Google Play and the App Store

One codebase, three outlets:

| Outlet | What it is | How it updates |
|---|---|---|
| Website / PWA | `dist/` on Firebase Hosting; iPhone users add it to the home screen | `firebase deploy` |
| Android app (Play) | Trusted Web Activity in `twa/`: Chrome showing the website, full screen | `firebase deploy` — the same deploy |
| iPhone app (App Store) | **Not now.** Capacitor shell in `ios/`, kept for when it is | Capgo, or an App Store release |
| Streamlit pilot | `streamlit/`, untouched by all of this | Merge to `main` |

**Chosen: PWA + TWA.** One deploy updates the website, every installed PWA and the Play app;
no Capgo subscription. The Play app is the website, so it needs one load with signal before it
works offline (the service worker then serves it, as on the web).

The Capacitor shells (`android/`, `ios/`) stay in the repository for one reason: the App Store
rejects a remote-website wrapper (4.2), so an iPhone store app — if it is ever wanted — has to be
Capacitor (§4, §5). `android/` is **not** uploaded to Play: it has the same app id as `twa/`,
and Play holds one app per id.

iPhone without the App Store: Safari → Share → «Προσθήκη στην οθόνη Αφετηρίας». There the
Google / Microsoft buttons are hidden (the redirect finishes in Safari and the installed app
stays signed out); trainers use username + password, athletes the email code.

---

## 0. Decisions that cannot change later

1. **App id `gr.powerhouse.app`.** Permanent in both stores the moment it is uploaded. It is also
   the sign-in return scheme (`gr.powerhouse.app://auth/callback`). Changing it means changing
   `capacitor.config.ts`, `APP_SCHEME` in `src/native/platform.ts`, the intent filter in
   `android/app/src/main/AndroidManifest.xml`, `CFBundleURLSchemes` in `ios/App/App/Info.plist`
   and the Android `applicationId` / Xcode bundle id — before the first upload, never after.
2. **The domain.** Every invite and share link the app hands out is built from
   `VITE_PUBLIC_ORIGIN`. Pick the final one (`app.powerhouse.gr`, not `*.web.app`) and connect
   it in Firebase Hosting → Add custom domain.
3. **Play account type.** *Personal*: before the first production release, a **closed test with
   at least 12 testers opted in for 14 days in a row** — start recruiting on day one.
   *Organization*: exempt, needs a D-U-N-S number (days to weeks).

## 1. Supabase — once, for both stores

1. Paste `trainhub-αθλητες-στην-εφαρμογη.sql` (015), then
   `trainhub-σημειωσεις-ιδιωτικες-προγραμμα-αθλητη.sql` (016), if they have not been pasted.
2. Authentication → URL Configuration → Redirect URLs, add **both**:
   - `https://<domain>/auth/callback` (website)
   - `gr.powerhouse.app://auth/callback` (store apps)
3. Authentication → Providers:
   - **Google**: in Google Cloud, a *Web* OAuth client (not Android/iOS — the flow runs through
     Supabase), redirect URI = the callback Supabase shows.
   - **Azure** (Microsoft): unchanged from the website.
   - **Apple** — required for the iPhone app: App Review rejects an app that offers Google
     sign-in without Sign in with Apple (4.8). In developer.apple.com: an App ID with *Sign in
     with Apple*, a **Services ID** (its return URL = the Supabase callback), and a **key**.
     Supabase generates the client secret from the key — **it expires after 6 months**; put a
     reminder in the calendar now, or every Apple sign-in fails on that day.
4. **Custom SMTP** (Authentication → Emails → SMTP Settings), before athletes sign up with an
   email and password: Supabase's built-in mail reaches only the project's own team members. The
   *Confirm signup* and *Magic Link* templates must contain `{{ .Token }}` — the app asks for a code.
   Athletes who use Google need none of this. The invitation itself is sent from the owner's own
   mail app, or shown as a QR.
5. `supabase functions deploy delete-account` and `supabase secrets set APP_ORIGIN=https://<domain>`.

## 2. Build settings for the store apps

`.env.production` (never committed):

```bash
VITE_SUPABASE_URL=…
VITE_SUPABASE_ANON_KEY=…
VITE_USERNAME_DOMAIN=powerhouse.gr
VITE_AUTH_PROVIDERS=google,azure,apple
VITE_PUBLIC_ORIGIN=https://<domain>
```

Without `VITE_PUBLIC_ORIGIN` every link the app shares points at `https://localhost`.

```bash
npm ci
npm run native:sync        # vite build + cap sync: dist/ → android/ and ios/
```

## 3. Android — the TWA in `twa/`

### 3.1 Tools, once
JDK 17+ and the Android SDK (Android Studio brings both; or Bubblewrap installs its own on first
run). `twa/twa-manifest.json` is the source of the project — host, colours, version, shortcuts.

### 3.2 The domain
The app opens `https://app.powerhouse.gr/` (`host` in `twa-manifest.json`). If the final domain
is different, change `host` and every URL in that file, then:

```bash
cd twa && npx @bubblewrap/cli update      # regenerates the Android project from twa-manifest.json
sed -i 's/jcenter()/mavenCentral()/g' build.gradle
```

The site must be live on that domain, over HTTPS, before the app can open full screen.

### 3.3 Upload key and build
```bash
cd twa
npx @bubblewrap/cli build        # first run: offers to create android.keystore (alias "upload")
```
Output: `app-release-bundle.aab` (for Play) and `app-release-signed.apk` (to try on a phone).
**Back up `android.keystore` and both passwords off the laptop**; it is git-ignored on purpose.
With Play App Signing (the default) a lost upload key can be reset through support.

Version: `appVersionCode` (+1 on **every** upload) and `appVersionName` in `twa-manifest.json`,
then `npx @bubblewrap/cli update`. Only a change to the app itself (name, icon, colours, domain)
needs a new upload; screens and logic ship with `firebase deploy`.

### 3.4 Digital Asset Links — without it the app shows an address bar
`public/.well-known/assetlinks.json` lists the keys allowed to open the site full screen. Replace
both placeholders:
- the **upload key**: `npx @bubblewrap/cli fingerprint generateAssetLinks` prints it;
- the **Play app signing key**: Play Console → Test and release → App integrity → App signing →
  SHA-256.

`firebase deploy`, then check `https://<domain>/.well-known/assetlinks.json` opens. The first
internal-testing install shows a URL bar until this is right; nothing else is wrong if it does.

### 3.5 Play Console
- Create the app → **Internal testing** → upload the `.aab`. Your trainers get it in minutes.
- **Listing** (Greek, plus English): `store/listing/el.md` / `en.md`, `store/play-icon-512.png`,
  the feature graphic and phone screenshots in `store/listing/`. New screenshots come from
  `npm run dev` with no `.env` — the seeded demo gym, so no real athlete appears in a public
  listing.
- **App access**: a reviewer username + password (a demo trainer, created the way Streamlit
  creates trainers). The reviewer cannot receive an email code.
- **Privacy policy**: `https://<domain>/privacy` (fill in the `[brackets]` in `public/privacy.html`).
- **Account deletion URL**: `https://<domain>/delete-account`. In-app deletion exists in both panels.
- **Data safety**: collects name, email, health & fitness (workouts; notes may mention
  injuries); encrypted in transit; deletable on request; not shared (Supabase and Firebase are
  processors); no ads.
- **Health apps declaration**: fitness tracking, not a medical device.
- **Target audience** 18+, content-rating questionnaire, ads: none.
- Path: Internal → Closed (12 × 14 days if personal) → Production.

### 3.6 Sign-in inside the app
Trainers: username + password, as on the web. Athletes: Google / Microsoft open the provider in
the same Chrome window and come back to `https://<domain>/auth/callback` — the website's own
redirect URL (§1.2); `gr.powerhouse.app://` is only for the Capacitor apps.

## 4. iOS — when you decide it is needed

### 4.1 What it costs
- Apple Developer Program, $99/year, enrolled as an **organization** if the business has a
  D-U-N-S number (the listing then shows the business name).
- A Mac with current Xcode. No Mac: a macOS CI runner (GitHub Actions `macos-latest`,
  Codemagic, Ionic Appflow) can build and upload; you still need Xcode once for signing setup
  unless the CI does automatic signing with an App Store Connect API key.

### 4.2 Build
```bash
npm run native:ios     # opens ios/App/App.xcodeproj (Swift Package Manager, no CocoaPods)
```
In Xcode → target *App* → Signing & Capabilities: your team, bundle id `gr.powerhouse.app`.
Version / Build in the General tab (Build +1 on every upload). Product → Archive → Distribute
→ App Store Connect → **TestFlight** first.

### 4.3 App Store Connect
- **App Privacy** labels: the same data as Play's data safety form, *linked to the user*, not
  used for tracking.
- **Sign-in information for review**: a demo trainer username and password, and one sentence:
  «Trainers sign in with a username and password issued by the gym; athletes sign in with
  Google, Microsoft, Apple or email after an invite.» Without it the review stops at the
  sign-in screen and is rejected.
- **Account deletion**: in-app, already there (5.1.1(v)).
- **Export compliance**: `ITSAppUsesNonExemptEncryption = false` is set (HTTPS only).
- No price, upgrade button or payment link inside the app — on either store. Gyms are invoiced
  outside it.

## 5. Live updates (Capgo)

Only for the Capacitor iPhone app, if it ever exists; the Play app (TWA) is updated by
`firebase deploy`.

What it does: a merged change to `src/` reaches installed store apps without a store review,
downloaded in the background and applied **when someone taps the update banner** — the same
banner and the same «not while the outbox holds writes» rule as the website
(`src/native/liveUpdate.ts`, `autoUpdate: 'onlyDownload'`).

What it cannot do: anything native — a new plugin, a permission, the icon, the app id, the
manifest. Those need §4 again. Capgo refuses a bundle built against another native version.

Both stores allow this for JS/HTML/CSS that does not change what the app is for (Apple's
Developer Program License Agreement on interpreted code,
Play's device-and-network-abuse policy). Shipping a new *purpose* through it is how you lose the
listing.

Setup, once:
```bash
npx @capgo/cli@latest login <API key from capgo.app>
npx @capgo/cli@latest app add gr.powerhouse.app
```

Every release of the web code:
```bash
npm run build
npx @capgo/cli@latest bundle upload --channel production --delta
```

Capgo is a paid service after the trial; check current pricing. The plugin can point at a
self-hosted update server instead (`updateUrl` in `capacitor.config.ts`) if that ever matters.

## 6. Which change needs what

| Change | Website | Store apps |
|---|---|---|
| Screen, text, logic in `src/` | `firebase deploy` — Play app included | (Capacitor iPhone app only) Capgo upload |
| App name, icon, colours, domain of the Play app | — | `twa-manifest.json` → `bubblewrap update` + `build` → Play upload |
| New Capacitor plugin, permission, icon, splash | — | store release (§4) |
| SQL migration | paste in Supabase | nothing (the capability probe covers the gap) |
| Streamlit | merge to `main` | — |

## 7. Repository notes

- `android/` and `ios/` are generated by `npx cap add` and then **edited by hand** (scheme,
  `allowBackup`, Info.plist). Commit them; never delete and regenerate without carrying the
  edits over. `npx cap sync` is safe — it only copies `dist/` and the plugin list.
- `public/.well-known/assetlinks.json` is what lets the Play app open full screen (§3.4). It deploys
  (`firebase.json` no longer ignores dotfiles).
- The service worker is not registered inside the Capacitor apps — the build is already on the
  device, and a second cache would fight Capgo's bundle swap.
- `twa/` is generated by Bubblewrap from `twa/twa-manifest.json`; edit that file and run
  `npx @bubblewrap/cli update`, never the Gradle files (one exception: `jcenter()` →
  `mavenCentral()`, repeated after every update). The service worker **does** run in the Play
  app: it is Chrome.
