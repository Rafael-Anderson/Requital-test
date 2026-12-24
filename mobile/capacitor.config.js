// The one place the app's addresses are set. A local test build points at your own
// machine: REQUITAL_ADMIN_URL=http://127.0.0.1:3001 REQUITAL_API_URL=http://127.0.0.1:3000 npx cap sync
const { version } = require("./package.json");

const adminUrl = process.env.REQUITAL_ADMIN_URL || "https://admin.requital.io";
const apiUrl = process.env.REQUITAL_API_URL || "https://api.requital.io";
const local = adminUrl.startsWith("http://");

/** @type {import('@capacitor/cli').CapacitorConfig} */
module.exports = {
  appId: "io.requital.app",
  appName: "Requital",
  webDir: "www",
  // Never logs what passes between the page and the phone in a build people install.
  loggingBehavior: "none",
  backgroundColor: "#0A1618",
  appendUserAgent: `RequitalApp/${version}`,
  server: {
    // The start screen (www/) is inside the app. It opens the admin, which then runs in
    // the app's own window; any other address opens outside the app.
    androidScheme: local ? "http" : "https",
    allowNavigation: local ? [new URL(adminUrl).origin, new URL(adminUrl).hostname] : [new URL(adminUrl).host],
    ...(local ? { cleartext: true } : {}),
  },
  ios: { contentInset: "never" },
  plugins: {
    SystemBars: { insetsHandling: "native", initialViewportFitValueHint: "cover" },
    Keyboard: { resize: "native" },
    RequitalShell: { adminUrl, apiUrl },
  },
};
