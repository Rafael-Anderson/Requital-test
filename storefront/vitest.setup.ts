import "@testing-library/jest-dom/vitest";
import { setImmediate } from "node:timers";
import { cleanup } from "@testing-library/react";
import { afterAll } from "vitest";

// Unmount what a file left on the page, then let React's scheduler run dry while
// `window` still exists. Work still queued when jsdom is torn down throws
// "window is not defined" as an unhandled error: every test green, the run red.
// `setImmediate` is imported so a file that left fake timers on cannot stall this.
afterAll(async () => {
  cleanup();
  await new Promise((resolve) => setImmediate(resolve));
});
