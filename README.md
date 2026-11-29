# Spark Route (web app)

Add a screenshot of your Spark batch. The app reads the addresses on your phone, shows arrival times, and opens
Google Maps with the stops in the same order as the screenshot. Stop D is always the Walmart closest to you.

## Put it on GitHub Pages
1. Create a new public repository on github.com (for example `spark-route`).
2. Click **Add file > Upload files** and drag in everything from inside this folder (all files plus the `icons` folder). Commit.
3. Go to **Settings > Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**,
   pick **main** and **/ (root)**, and save.
4. After a minute, your app is live at `https://YOUR-USERNAME.github.io/spark-route/`.

## Install on your phone
Open that link in Chrome on your Samsung, tap the menu (three dots), then **Add to Home screen** or **Install app**.

## Turn on accounts (optional, free)
Accounts let you sign in with email and password or Google and keep your routes on every device. They run on Firebase,
Google's free backend. You do this once:

1. Go to https://console.firebase.google.com, click **Create a project**, name it (for example `spark-route`), and finish the steps. You can turn Google Analytics off.
2. In the left menu open **Build > Authentication**, click **Get started**, and on the **Sign-in method** tab turn on **Email/Password** and **Google** (pick your email as the support email for Google).
3. Still in Authentication, open **Settings > Authorized domains** and click **Add domain**. Enter `YOUR-USERNAME.github.io`.
4. Open **Build > Firestore Database**, click **Create database**, choose **Production mode**, pick a location near you (for example `northamerica-northeast1`), and finish.
5. In Firestore open the **Rules** tab, replace everything with the contents of `firestore.rules`, and click **Publish**. This keeps each person's routes private to them.
6. Open **Project settings** (the gear next to Project Overview), scroll to **Your apps**, click the web icon (`</>`), register an app, and copy the `firebaseConfig` values.
7. Open `firebase-config.js`, replace `window.SPARK_ROUTE_FIREBASE = null;` with your values (the example at the top shows the format), and upload the file to GitHub.

The values in `firebase-config.js` are meant to be public. The rules in step 5 are what protect the data.

## Notes
- Addresses are looked up with OpenStreetMap and drive times come from the public OSRM server, so times are estimates without live traffic. Google Maps does the real navigation.
- Your nearest Walmart is found with OpenStreetMap data (Overpass) from your phone's location, by straight-line distance. If it can't be found, stop D is "Walmart" and Google Maps picks the closest one.
- The screenshot is read on your phone and never uploaded. Only the addresses and your location are sent to look up times and stores. If you sign in, the customer addresses of each route are saved to your account.
- Stops A, B and C are your customers (up to 3). Change `MAX_CUSTOMER_STOPS` at the top of `app.js` to change that.
- Settings (the sliders icon): theme, units, and your account.
- The Android back button goes to the front page. If Settings is open, it closes Settings first.
- After you update files, bump `CACHE` in `sw.js` so phones pick up the new version.
