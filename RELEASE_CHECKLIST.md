# FORSATI DZ — Cross-Platform Release, Deployment & Store Readiness Guide

**Application ID (Android Package ID & iOS Bundle ID):** `dz.forsati.app`  
**Firebase Project ID:** `gen-lang-client-0135957083`  
**Named Firestore Database:** `ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7`  
**Cloud Storage Bucket:** `gen-lang-client-0135957083.firebasestorage.app`

---

## 1. Web & PWA Installation Instructions

### Configured Artifacts
- `index.html`: RTL/LTR metadata, `viewport-fit=cover`, `theme-color: #0D9488`, Apple standalone meta tags, `apple-touch-icon.png`.
- `vite.config.ts`: `VitePWA` (`registerType: 'autoUpdate'`), precaching static shell assets (`dist/sw.js`) with `navigateFallbackDenylist: [/^\/api\//, /^\/__\//]`.
- Privacy Guarantee: `dist/sw.js` **only** precaches static app shell assets and Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`). Firestore documents, Cloud Storage CV blobs, Auth tokens, messages, and `/api/*` endpoints are **never** cached.
- Icons in `/public/`: `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`, `icon.svg`.

### End-User Installation
- **Android (Chrome / Edge):** Open the HTTPS production URL, tap **Install app** (`PWAInstallButton` or browser menu -> *Install app*).
- **iOS (Safari):** Open the HTTPS production URL in Safari -> tap **Share** -> **Add to Home Screen**.
- **Desktop (Chrome / Edge):** Click the install icon in the address bar or use the in-app install button.

---

## 2. Firebase Security & Render Deployment Checklist (Gated)

**Current hosting:** Render Web Service `forsati-dz` (Free plan, Frankfurt), branch `main`, health check `/api/health`. Do not switch to Cloud Run or enable billing as part of this guide.

**CI release gate:** GitHub Actions must pass all of the following on the proposed commit:
- TypeScript check: `bun run lint`
- Firestore rules lint: `./node_modules/.bin/eslint firestore.rules`
- Named Firestore database checks: `bun run test:named-db` (4 tests)
- Unit/HTTP tests: `bun run test` (65 tests at the 2026-12-15 audit)
- Auth, Firestore, Storage and messaging Emulator suite: `bun run test:emulator` (23 tests at the 2026-12-15 audit)
- Production frontend build: `bun run build`

Test counts are snapshots from the recorded CI run and may change as tests are added.

### Firebase Console checks (manual; not proven by Emulator CI)
For project `gen-lang-client-0135957083`:
1. Verify Email/Password and Google sign-in providers in Firebase Authentication.
2. Verify the production web domain is listed under Authentication authorized domains.
3. Confirm the named Firestore database `ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7` is the database used by the app and that the deployed rules match `firestore.rules`.
4. Confirm Storage bucket `gen-lang-client-0135957083.firebasestorage.app` exists and deployed rules match `storage.rules`.
5. Verify FCM / Web Push configuration separately. A public VAPID key alone does not authorize server-side FCM sending.

### Render environment and server capabilities
- Keep the Render service on the Free plan; no billing account or Cloud Run migration is required for this hosting path.
- `VITE_FIREBASE_VAPID_KEY` is a public build-time key; it is not a server credential.
- `FIREBASE_SERVICE_ACCOUNT_JSON` enables server-side Firestore operations such as durable push-token registration and account-retention/deletion tasks. Without it, those server capabilities are unavailable or fall back to limited in-memory behavior where implemented.
- `FIREBASE_FCM_SERVICE_ACCOUNT_JSON` is the separate server-side FCM sender credential. Without it, push delivery is unavailable; in-app notifications remain stored independently.
- `GEMINI_API_KEY` is optional for enhanced AI matching; deterministic matching fallback remains available.
- `APP_URL` and `ALLOWED_ORIGINS` are optional when the server can use Render's external URL and its configured origin behavior.
- Never put service-account JSON, private keys, or API secrets in GitHub source files or browser-visible `VITE_*` variables. Do not paste credentials into chat.

### Render release sequence (manual approval required)
1. Review and merge the tested GitHub pull request into `main`.
2. Confirm Render Auto-Deploy is enabled and the new deployment is healthy.
3. Confirm the deployed commit SHA matches the merged `main` commit.
4. Test `/api/health`, sign-in, account/profile loading, job and service workflows, CV operations, messaging, and in-app notifications with authorized test accounts.
5. Test web push only after the server credentials and Firebase Web Push configuration are securely provisioned.
6. Do not deploy Firebase rules to the live project until the live Firebase project settings and rule diffs have been independently checked.

Production deployment and Firebase Console changes are separate release gates. Emulator success does not prove live project configuration or real-account end-to-end behavior.

## 3. Android Build Instructions (`dz.forsati.app`)

**Prerequisites (External Build Machine):** Node.js 24.12+, Java JDK 21, Android Studio / Android SDK (API 34+), Gradle.

1. Build web assets:
   ```bash
   bun run build
   ```
2. Install Capacitor dependencies & native plugins in your local/CI mobile build branch:
   ```bash
   npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/app @capacitor/splash-screen @capacitor/push-notifications
   npx cap add android
   npx cap sync android
   ```
3. Configure native Android assets & Firebase:
   - Add `google-services.json` from Firebase Console (registered for Android package `dz.forsati.app` with SHA-1/SHA-256 signing fingerprints) into `android/app/google-services.json`.
   - Generate adaptive launcher icons and splash screens (`#0D9488`) from `public/pwa-512x512.png` using `@capacitor/assets` (`npx capacitor-assets generate --android`).
   - Add Deep Link `intent-filter` for `dz.forsati.app://` and verified HTTPS App Links in `android/app/src/main/AndroidManifest.xml`.
   - Ensure `uses-permission` is limited to `INTERNET` and `POST_NOTIFICATIONS` (API 33+); CV selection uses Android's built-in Storage Access Framework (`<input type="file">`) without broad `READ_EXTERNAL_STORAGE`.
4. **Testing APK Build:**
   ```bash
   cd android && ./gradlew assembleDebug
   # Output: android/app/build/outputs/apk/debug/app-debug.apk
   ```
5. **Signed Release AAB Build (Google Play):**
   - Generate/configure upload keystore (`upload-keystore.jks`) in `android/keystore.properties` (never commit `.jks` or passwords).
   ```bash
   cd android && ./gradlew bundleRelease
   # Output: android/app/build/outputs/bundle/release/app-release.aab
   ```

---

## 4. iOS Build Instructions (`dz.forsati.app`)

**Prerequisites (External macOS Machine):** macOS, Xcode 15+, CocoaPods (`pod`), Apple Developer account.

1. Build web assets and add iOS Capacitor project:
   ```bash
   bun run build
   npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/app @capacitor/splash-screen @capacitor/push-notifications
   npx cap add ios
   npx cap sync ios
   ```
2. Configure Xcode project (`ios/App/App.xcworkspace`):
   - Set **Bundle Identifier** to `dz.forsati.app`.
   - Place `GoogleService-Info.plist` (registered for `dz.forsati.app` in Firebase Console) into `ios/App/App/GoogleService-Info.plist`.
   - Add **App Icons** (`Assets.xcassets/AppIcon`) and **LaunchScreen.storyboard** (`#0D9488`) using `npx capacitor-assets generate --ios`.
   - Enable **Push Notifications** and **Background Modes -> Remote notifications** capabilities, plus **Associated Domains** (`applinks:<your-production-domain>`) and URL Scheme `dz.forsati.app`.
   - Configure `Info.plist`: `LSSupportsOpeningDocumentsInPlace` (`YES`) for CV file picker/export, and `GIDClientID` / `CFBundleURLTypes` if native Google redirect is enabled.
3. **Simulator / Ad-Hoc Test & App Store IPA Archive:**
   - Open `ios/App/App.xcworkspace` in Xcode -> select **Any iOS Device (arm64)** -> **Product -> Archive** -> distribute via **App Store Connect** (`.ipa`).

---

## 5. Google Play Console Checklist

- [ ] Google Play Developer account verified (identity & D-U-N-S if organization).
- [ ] Package ID locked to `dz.forsati.app` and Play App Signing enabled.
- [ ] Signed `.aab` uploaded to Internal Testing track first; verify Google OAuth redirect, CV upload/download, back button, and RTL/LTR rendering on real Android devices.
- [ ] Store listing localized in **Arabic (`ar`)** and **French (`fr`)** with screenshots, feature graphic (`1024x500`), and `512x512` icon.
- [ ] **Data Safety** form completed (Email, display name, wilaya, optional phone/address, optional CV PDF/Word; encrypted in transit via HTTPS/TLS; account deletion/suspension controls documented).
- [ ] **Target Audience / Age Gate** set to **18+** (matches mandatory adult self-declaration gate).

---

## 6. Apple App Store Connect Checklist

- [ ] Active Apple Developer Program membership (`dz.forsati.app` registered as App ID with Push Notifications & Associated Domains).
- [ ] APNs Key (`.p8`) uploaded to Firebase Console -> **Project Settings -> Cloud Messaging**.
- [ ] Signed `.ipa` uploaded via Xcode Organizer / Transporter; tested via **TestFlight** on iPhone (notch safe areas verified) and iPad.
- [ ] Privacy Nutrition Labels completed (Contact Info, User Content/CVs, Identifiers — not used for cross-app tracking).
- [ ] App Review notes include demo test credentials and explanation of 18+ self-declaration gate and no government-ID collection.
- [ ] Age Rating set to **17+/18+** equivalent as applicable, with localized Arabic/French metadata and public Privacy Policy URL.

---

## 7. Required External Accounts & Credentials

| Service / Store | Purpose | Required Credentials (Never Commit) |
| :--- | :--- | :--- |
| **GitHub** | CI Emulator verification (`firebase-emulator-tests.yml`) | Repository access on `main` (uses zero Firebase secrets) |
| **Firebase / Google Cloud** | Auth, Firestore (`ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7`), Storage, FCM | `firebase login` owner/admin auth, server service account `roles/datastore.user` + `cvs/` IAM, `GEMINI_API_KEY` (server-side only), Android `google-services.json`, iOS `GoogleService-Info.plist` |
| **Google Play Console** | Android `.aab` distribution | Play Developer account, upload keystore `.jks` + passwords |
| **Apple Developer / App Store Connect** | iOS `.ipa` signing & distribution | Apple Developer membership, Distribution Certificate, Provisioning Profile, APNs `.p8` key |
| **Production Web Host** | Hosting `server.ts` + HTTPS domain + `/.well-known/` links | HTTPS domain for App Links / Universal Links, `assetlinks.json`, `apple-app-site-association` |

---

## 8. Privacy & Permissions Checklist

- [x] **18+ Eligibility Enforced Client & Server-Side:** `isAdultConfirmed` defaults to `false`, requires explicit confirmation after registration and Google OAuth, and is enforced in `firestore.rules` across all marketplace writes.
- [x] **Zero Government ID Collection:** App explicitly prohibits collecting national ID cards or biometric documents.
- [x] **Strict PII Isolation:** Email, phone, address, and CV metadata reside exclusively in `/users/{uid}/private/info` (readable/writable only by owner and verified admins).
- [x] **Verified CV Handling:** Magic-byte validation + SHA-256 verification on `/api/cv/validate` requires verified Firebase Bearer auth; Storage Rules isolate `cvs/{uid}/{fileName}` with `allow list: if false`.
- [x] **Account Deletion & Reports Retention:** Server-verified Storage -> Firestore -> Auth deletion lifecycle plus SA-authenticated `reports` anonymization (`reporterId -> deleted_account`) and 180-day TTL purge on resolved/dismissed reports.
- [x] **Suspended Account Lockout:** Suspended users cannot publish, apply, request services, message, or self-reactivate.
- [x] **PWA Cache Isolation:** Service worker precaches only static shell assets and excludes `/api/*`, `/__*`, Firestore, Auth, and Storage objects.
- [x] **Minimal Mobile Permissions:** Only `INTERNET` and optional `POST_NOTIFICATIONS` (Push) — no background location, contacts, microphone, or broad storage permissions.

*Status (2026-12-16): The current `main` commit is `e1973e258baab97d6362712b5ef60bd2d4b1a887`. GitHub Actions run #60 completed successfully: TypeScript check, Firestore rules lint, named-database checks (4), unit/HTTP tests (65), Auth/Firestore/Storage/Messaging Emulator suite (23), and production Vite build all passed. These results verify the tested repository commit and isolated CI environment only; they do not prove live Firebase Console configuration, production push delivery, or real-account end-to-end behavior. The Render-hosted web service remains on the separately managed release path described above. Android/iOS signed release artifacts and store submissions are not evidenced by this CI run and remain separate external build/release tasks. Keep production rollout gated on the manual Firebase and Render checks above, secure provisioning of any required server credentials, and external signed mobile builds.*
