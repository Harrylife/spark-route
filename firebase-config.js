// Accounts are optional. The app works without them; routes just aren't saved.
// To turn accounts on, create a free Firebase project (steps are in README.md) and paste your web app settings here:
//
// window.SPARK_ROUTE_FIREBASE = {
//   apiKey: "AIzaSyBOQJCsrWbeKxt_Jq6S0yr4ivb5aUvXOPM",
//   authDomain: "spark-route-f8f20.firebaseapp.com",
//   projectId: "park-route-f8f20",
//   appId: "1:99831596984:web:6d60d611ca3ab99f12f14d"
// };
const app = initializeApp(firebaseConfig);
