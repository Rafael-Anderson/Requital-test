import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { act, cleanup, configure, getConfig } from "@testing-library/react";
import { createRoot, type Root } from "react-dom/client";

// vitest.config.ts doesn't set test.globals, so @testing-library/react's own
// auto-cleanup (which registers against a global `afterEach`) never fires —
// each render() left its DOM mounted for the next test, so a later test's
// document.querySelector could pick up a previous test's element. Explicit
// afterEach(cleanup) doesn't depend on that global and always runs.
afterEach(cleanup);

// lib/dialogs.tsx mounts each in-app confirm/prompt in its own root on <body>,
// outside what cleanup() unmounts: drop any left open by a test.
afterEach(() => {
  document.querySelectorAll("[data-dialog-host]").forEach((n) => n.remove());
});

// findBy and waitFor end as soon as the text is on the page, which on a busy machine is
// before React has run the effects of that render: the listener a test is about to use
// is not there yet. React runs every waiting effect before it renders anything else, so
// an empty render after each wait closes that gap.
const { asyncWrapper } = getConfig();
let empty: Root | undefined;
configure({
  asyncWrapper: async (run) => {
    const result = await asyncWrapper(run);
    if (typeof document !== "undefined") {
      empty ??= createRoot(document.createElement("div"));
      act(() => empty!.render(null));
    }
    return result;
  },
});
