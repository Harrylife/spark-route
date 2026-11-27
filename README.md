# Spark Route (web app)

Add a screenshot of your Spark batch, and the app reads the addresses on your phone, shows arrival times,
and opens Google Maps with the stops in the same order as the screenshot.

## Put it on GitHub Pages
1. Create a new public repository on github.com (for example `spark-route`).
2. Click **Add file > Upload files** and drag in everything from inside this folder
   (`index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest`, `README.md`, and the `icons` folder). Commit.
3. Go to **Settings > Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**,
   pick **main** and **/ (root)**, and save.
4. After a minute, your app is live at `https://YOUR-USERNAME.github.io/spark-route/`.

## Install on your phone
Open that link in Chrome on your Samsung, tap the menu (three dots), then **Add to Home screen** or **Install app**.
It then opens full screen like any other app.

## Notes
- No API key or billing needed. Addresses are looked up with OpenStreetMap (Nominatim) and drive times come from
  the public OSRM server, so times are estimates without live traffic. Google Maps does the real navigation.
- The screenshot is read on your phone and never uploaded. Only the addresses and your location are sent to look up times.
- Settings (the sliders icon, top right): theme (Default dark, Light, Green, Blue, Purple) and units (Metric default, Imperial). Choices are saved on the phone.
- Change `MAX_STOPS` at the top of `app.js` to change the stop limit.
- After you update files, bump `CACHE` in `sw.js` (for example `sparkroute-v2`) so phones pick up the new version.
