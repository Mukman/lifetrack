# LifeTrack

A free, private app for tasks, habits, your daily plan (My Day), income and expenses, a monthly budget and savings goals.

- No server, no account, no cost. Everything is saved on your own device.
- Works offline and can be installed on your phone like a normal app.
- Currency defaults to ETB, and dates use Addis Ababa time. You can change the currency in More > Settings.

**Important:** data does not sync between devices. Use More > Backup > Download backup now and then, and "Restore from file" to move data to another phone or computer.

## Put it online for free (pick one)

### Option A: Netlify Drop (easiest, 2 minutes)
1. Go to https://app.netlify.com/drop and sign up free.
2. Drag the whole `lifetrack` folder onto the page.
3. Netlify gives you a link like `https://something.netlify.app`. Open it on your phone.
4. To update later: open your site in Netlify, go to Deploys, and drag the folder again.

### Option B: GitHub Pages
1. Create a free account at https://github.com and make a new public repository named `lifetrack`.
2. Click "uploading an existing file" and drag in everything inside this folder (including the `icons` folder). Commit.
3. Open Settings > Pages. Under "Build and deployment", choose "Deploy from a branch", pick `main` and `/ (root)`, then Save.
4. After a minute your app is at `https://YOUR-USERNAME.github.io/lifetrack/`.

## Install on your phone
- **Android (Chrome):** open the link, tap the ⋮ menu, then "Install app" or "Add to Home screen".
- **iPhone (Safari):** open the link, tap Share, then "Add to Home Screen".

## Updating the app files
If you change any file, open `sw.js` and change `lifetrack-v1` to `lifetrack-v2` (and so on). That tells installed phones to fetch the new version.

## Try it on your computer
Open a terminal in this folder and run `python3 -m http.server 8000`, then visit http://localhost:8000.
(Opening `index.html` directly also works, but offline mode and install need a web address.)

## Files
- `index.html` page layout
- `styles.css` look and light/dark theme
- `app.js` all the app logic
- `manifest.webmanifest`, `sw.js`, `icons/` make it installable and offline

## SMS auto-import
See `SMS-SETUP.md`. Needs the Supabase tables in `supabase/sms.sql` and the `sms-ingest` function in `supabase/functions/sms-ingest/` (deploy with JWT verification off).

## Design system and code layout (v11)
- `styles.css`: design tokens (type scale, 4px spacing, radii, light/dark colors, chart palette), then layout (bottom tab bar on phones, sidebar and two-column dashboard from 900px), components, and accessibility rules (focus rings, reduced motion, forced colors).
- `ui.js`: icons, toast with Undo, confirm dialog, inline form validation, empty/loading helpers.
- `charts.js`: SVG charts (category donut, 6-month income vs spending, 7-day spending). Colors come from CSS variables so dark mode just works.
- `app.js`: data, sync, SMS, alarms and the screens. `sync.js`, `smsparse.js` and the `supabase/` folder are unchanged.
- Bump `VERSION` in `sw.js` after any change so installed phones update.
