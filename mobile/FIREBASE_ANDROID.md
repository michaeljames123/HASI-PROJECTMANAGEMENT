# Android Firebase + Google Sign-In (`task-1-f6127`)

Project: [Firebase Authentication providers](https://console.firebase.google.com/project/task-1-f6127/authentication/providers)

## Fix `auth/configuration-not-found`

That error means **Google is not enabled** (or not saved) in Firebase Authentication for `task-1-f6127`.

1. Open the link above (same account that owns the project).
2. Click **Google** → **Enable** → choose a support email → **Save**.
3. Expand Google → copy the **Web client ID** (`….apps.googleusercontent.com`).

## Mobile setup

1. **Android app** in Firebase (package `com.company.task1`):
   - [Project settings → Android app](https://console.firebase.google.com/project/task-1-f6127/settings/general/android:com.company.task1)
   - Download **google-services.json** → save as `mobile/google-services.json`.
2. Create `mobile/.env`:
   ```
   EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=<Web client ID from step 3>
   ```
   Or run (after Google is enabled and `google-services.json` is in place):
   ```bash
   cd mobile
   npm run setup:google
   ```
3. Native build (Google Sign-In does **not** work in Expo Go):
   ```bash
   npm install
   npm run prebuild
   npm run android
   ```
4. Restart Expo after changing `.env`: `npm start`

## Notes

- Web API must use the same Firebase project (`web/.env.local` → `task-1-f6127`).
- Keep the web server running: `cd web && npm run dev`.
