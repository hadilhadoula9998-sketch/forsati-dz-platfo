# FORSATI DZ — فرصتي DZ

منصة رقمية ثنائية اللغة (العربية RTL / الفرنسية LTR) لربط الباحثين عن عمل، الشركات، المستقلين، الحرفيين، والزبائن عبر جميع ولايات الجزائر الـ58.

---

## Architecture Overview

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + `vite-plugin-pwa` (Workbox).
- **Backend Server (`server.ts`):** Express server serving:
  - `GET /api/health` — service status & optional Gemini matching availability.
  - `POST /api/match` — authenticated & eligibility-checked server matching endpoint (`computeDeterministicMatch` + optional quota-guarded Gemini enhancement).
  - `POST /api/fraud-check` — authenticated & eligibility-checked anti-fraud and salary/price sanity validation.
  - `POST /api/cv/validate` — authenticated & eligibility-checked binary magic-bytes validation + SHA-256 hashing (`PDF` / `DOC` / `DOCX`, max 5 MB).
  - `POST /api/account/delete` — authenticated self-service Firebase Auth account deletion requiring fresh re-authentication (`auth_time <= 15m`).
- **Database & Storage:**
  - Named Firestore database: `ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7`
  - Storage bucket: `gen-lang-client-0135957083.firebasestorage.app`
  - Security rules: `firestore.rules` and `storage.rules` (strict PII isolation, 18+ eligibility enforcement, suspension blocking, linked notifications, and CV storage isolation).
- **Mobile Wrapper:** Capacitor configuration (`capacitor.config.json`, App ID `dz.forsati.app`) ready for Android/iOS native wrapping.

---

## Environment Variables (`.env.example`)

Copy `.env.example` to `.env` for local runs and configure secrets **only** in server environment variables (never in `VITE_*` client variables):

- `GEMINI_API_KEY`: Optional server-side key for `/api/match` AI enhancement (falls back to deterministic matching when omitted).
- `APP_URL` / `ALLOWED_ORIGINS`: Optional origin allowlist entries for Express CORS enforcement.
- `PORT`: Server listening port (defaults to `3000`).

---

## Local Verification & Test Commands

```bash
# 1. TypeScript type-check
npm run lint

# 2. Firestore security rules lint
./node_modules/.bin/eslint firestore.rules

# 3. Unit & HTTP endpoint security tests
npm run test

# 4. Named Firestore database alignment & equivalence tests
npm run test:named-db

# 5. Firebase Auth + Firestore + Storage Emulator tests (requires Java 21 + Firebase CLI)
npm run test:emulator

# 6. Production web + PWA build
npm run build
```

---

## CI / Emulator Handoff

GitHub Actions workflow `.github/workflows/firebase-emulator-tests.yml` installs **Java 21**, **Node 24.12.0**, and `firebase-tools`, then executes `tests/firebase.rules.emulator.test.ts` against Auth, Firestore, and Storage emulators.

---

## Production & Mobile Checklist

See [`RELEASE_CHECKLIST.md`](./RELEASE_CHECKLIST.md) for pre-release verification items including Firebase Console configuration, rules deployment, PWA audit, and Android/iOS build signing steps.
