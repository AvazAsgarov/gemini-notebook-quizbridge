# Google Chrome Extension Publishing & OAuth Setup Guide

This guide details how to load the **QuizBridge** extension locally, configure the Google Cloud Console for the Google Forms API, and publish it on the Chrome Web Store.

---

## Part 1: How to Load the Extension Locally (For Testing)

1. Open Google Chrome.
2. Go to the Extensions page by typing `chrome://extensions/` in the URL bar.
3. Enable **Developer mode** in the top-right corner using the toggle switch.
4. Click the **Load unpacked** button in the top-left corner.
5. Select the `zealous-fermi` folder where your extension files reside.
6. The extension is now loaded! You can pin it to your toolbar.
7. *Note the Extension ID* (e.g., `abcdefghijklmnopqrstuvwxyzabcdef`). You will need this ID to get your Google OAuth client ID.

---

## Part 2: How to Configure Google OAuth for Google Forms Integration

Since the extension creates Google Forms directly in your users' Google Drive, you must register an OAuth client ID in the **Google Cloud Console** (100% free).

### Step 1: Create a Google Cloud Project
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Log in with your Google account.
3. Click the Project dropdown menu at the top of the page and select **New Project**.
4. Give it a name (e.g., `QuizBridge`) and click **Create**.

### Step 2: Configure the OAuth Consent Screen
1. In the left navigation menu, go to **APIs & Services** > **OAuth consent screen**.
2. Select **External** (so any user with a Gmail account can use it) and click **Create**.
3. Fill out the required App information:
   * **App name:** `QuizBridge`
   * **User support email:** Your email address.
   * **Developer contact information:** Your email address.
4. Click **Save and Continue**.
5. In the **Scopes** step, click **Add or Remove Scopes** and add this scope:
   * `.../auth/forms.body` (to create and edit Google Forms)

   > QuizBridge deliberately requests **only** this one scope (least privilege) — it does not need general Drive access.
6. In the **Test users** step, click **Add Users** and add your own Gmail address (and any other test accounts). This allows you to log in while the app is in "Testing" mode.
7. Click **Save and Continue** to finish.

### Step 3: Create your OAuth 2.0 Client ID
1. In the left navigation menu, go to **APIs & Services** > **Credentials**.
2. Click **+ Create Credentials** at the top and select **OAuth client ID**.
3. Set the **Application type** to **Chrome extension**.
4. Fill out the details:
   * **Name:** `QuizBridge Extension`
   * **Item ID:** Paste your unique Chrome Extension ID (from `chrome://extensions/` e.g., `abcdefghijklmnopqrstuvwxyzabcdef`).
5. Click **Create**.
6. Google will display your **Client ID** (a long string ending in `.apps.googleusercontent.com`). Copy it!

### Step 4: Update the manifest.json File
1. Open the [manifest.json](file:///C:/Users/avaza/Documents/antigravity/zealous-fermi/manifest.json) file in your code editor.
2. Find the `"oauth2"` block:
   ```json
   "oauth2": {
     "client_id": "REPLACE_WITH_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
     "scopes": [
       "https://www.googleapis.com/auth/forms.body"
     ]
   }
   ```
3. Replace `"REPLACE_WITH_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com"` with your actual copied Client ID.
4. Save the file.
5. In `chrome://extensions/`, click the **Refresh/Reload** icon on the QuizBridge card to apply the changes.

---

## Part 3: How to Publish on the Chrome Web Store

1. Go to the [Chrome Web Store Developer Console](https://chrome.google.com/webstore/devconsole/).
2. Log in with your Google account.
3. Pay the **$5 USD one-time developer registration fee** (Google's requirement).
4. Build the ZIP with the bundled script (it packages only the shipped files and refuses to run if a credential file is present):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\package-extension.ps1
   ```
   This creates `dist/QuizBridge-v<version>.zip` with `manifest.json` at the root.
5. Click **New Item** and upload that ZIP file.

> ⚠️ **Extension ID note:** an unpacked extension's ID changes per machine unless pinned. The stable, permanent ID is assigned on your **first Web Store upload** — after that first upload, create/update the "Chrome extension"-type OAuth client (Part 2, Step 3) using the store-assigned ID, update `manifest.json`, rebuild the ZIP, and upload the update. Also remember to **Enable the Google Forms API** under *APIs & Services → Library* in the same Cloud project.
6. Fill in the store listing information:
   * Description, screenshots, icons, and category.
   * Under the **Privacy tab**, explain that the extension operates 100% locally and only requests Google Drive permissions to create Google Forms on the user's behalf.
7. Submit for review! Google typically reviews and publishes extensions within 2–5 days.
