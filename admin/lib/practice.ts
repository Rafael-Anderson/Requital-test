// Practice mode at the point of sale (backend/src/pos/practice). It belongs to this browser
// tab only: a new tab, or the app opened again, is always the real till. Going in and out
// loads the page anew, so nothing on the screen can be half real.
const KEY = "requital-till-practice";

const chosen = () => {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
/** Only the point of sale has a practice. Settings and everything else are always real. */
export const practising = () => typeof window !== "undefined" && /^\/pos(\/|$)/.test(location.pathname) && chosen();

export function setPractice(on: boolean) {
  try {
    if (on) sessionStorage.setItem(KEY, "1");
    else sessionStorage.removeItem(KEY);
  } catch {
    // Without storage there is no practice mode, and the till stays real.
  }
}
export function goPractise(on: boolean, to = "/pos") {
  setPractice(on);
  location.assign(to);
}

export const PRACTICE_PAPER = "PRACTICE. NOT A REAL RECEIPT.";
