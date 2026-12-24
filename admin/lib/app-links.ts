// What tells Android and iPhone that links to this site may open in the Requital app.
// Empty until the store accounts exist: then the two values below are public (they are
// not keys) and come from the Play Console and the Apple developer account.
// How: docs/reference/mobile-app.md, "Links that open in the app".
export const APP_ID = "io.requital.app";
/** SHA-256 fingerprints of the certificates that sign the Android app, "AB:CD:...". */
export const ANDROID_CERTIFICATES: string[] = [];
/** Ten characters, from the Membership page of the Apple developer account. */
export const APPLE_TEAM_ID = "";

export const androidLinks = (certificates: string[]) =>
  certificates.length === 0
    ? null
    : [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: APP_ID, sha256_cert_fingerprints: certificates } }];

// Not every page: a driver's own link, and pages somebody without an account opens, stay
// in the browser.
const STAY_IN_BROWSER = ["/driver/*", "/platform", "/platform/*", "/signup", "/legal/*", "/support", "/verify-email", "/impersonation-ended"];

export const appleLinks = (teamId: string) =>
  !teamId
    ? null
    : {
        applinks: { details: [{ appIDs: [`${teamId}.${APP_ID}`], components: [...STAY_IN_BROWSER.map((path) => ({ "/": path, exclude: true })), { "/": "*" }] }] },
        webcredentials: { apps: [`${teamId}.${APP_ID}`] },
      };
