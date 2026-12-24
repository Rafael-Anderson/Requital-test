import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getTheme, getThemeBuilder, publishTheme, updateThemeDraft } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import type { Theme, ThemeConfig, ThemeSettings } from "@/lib/types";
import { ToastProvider } from "@/components/ui/Toast";
import { newSection } from "./theme/sections";
import { carryOver, stable, useThemeEditor } from "./useThemeEditor";

vi.mock("@/lib/dialogs", () => ({ confirmDialog: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  getTheme: vi.fn(),
  getThemeBuilder: vi.fn(),
  updateThemeDraft: vi.fn(),
  publishTheme: vi.fn(),
}));

const config = {
  globalSettings: { logo: {}, productCards: {}, colorSchemes: [] },
  header: { settings: { announcementBar: { managed: true, enabled: false, messages: [] } }, blocks: [] },
  footer: { settings: {}, blocks: [] },
  sections: [
    { ...newSection("hero"), id: "a", order: 0 },
    { ...newSection("rich_text"), id: "b", order: 1 },
  ],
} as unknown as ThemeConfig;

let server: Theme;
const saved = () => vi.mocked(updateThemeDraft).mock.calls;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  window.history.replaceState(null, "", "/theme/7/builder");
  server = { id: 7, name: "Mine", isPublished: true, revision: 3, config, publishedConfig: config } as unknown as Theme;
  vi.mocked(getTheme).mockResolvedValue(null as never);
  vi.mocked(getThemeBuilder).mockImplementation(async () => server);
  vi.mocked(updateThemeDraft).mockReset().mockImplementation(async (_id, data) => (server = { ...server, ...(data as object), revision: server.revision + 1 } as Theme));
  vi.mocked(publishTheme).mockReset().mockImplementation(async () => (server = { ...server, publishedConfig: server.config, isPublished: true, revision: server.revision + 1 } as Theme));
});
afterEach(() => vi.useRealTimers());

async function open() {
  const hook = renderHook(() => useThemeEditor(7), { wrapper: ToastProvider });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}
const order = (c: ThemeConfig | null) => [...c!.sections].sort((x, y) => x.order - y.order).map((s) => s.id);
const pause = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("saving", () => {
  it("saves a change by itself, once, and says which revision it started from", async () => {
    const { result } = await open();
    act(() => result.current.moveSection("a", 1));
    act(() => result.current.moveSection("a", -1));
    act(() => result.current.moveSection("a", 1));
    expect(result.current.saveState).toBe("unsaved");
    expect(saved()).toHaveLength(0);
    await pause(1300);
    expect(result.current.saveState).toBe("saved");
    expect(saved()).toHaveLength(1);
    expect(saved()[0][1]).toMatchObject({ baseRevision: 3 });
    expect(order((saved()[0][1] as { config: ThemeConfig }).config)).toEqual(["b", "a"]);
  });

  it("does not lose a change made while a save is on its way", async () => {
    const { result } = await open();
    let answer = () => {};
    vi.mocked(updateThemeDraft).mockImplementationOnce(
      (_id, data) => new Promise((done) => (answer = () => done((server = { ...server, ...(data as object), revision: 4 } as Theme)))),
    );
    act(() => result.current.moveSection("a", 1));
    await pause(1300);
    expect(result.current.saveState).toBe("saving");
    act(() => result.current.toggleSection("b"));
    await act(async () => answer());
    await waitFor(() => expect(result.current.saveState).toBe("saved"));
    expect(saved()).toHaveLength(2);
    expect(saved()[1][1]).toMatchObject({ baseRevision: 4 });
    expect((saved()[1][1] as { config: ThemeConfig }).config.sections.find((s) => s.id === "b")!.visible).toBe(false);
  });

  it("stops when another window saved first, and saves over it only when asked", async () => {
    const { result } = await open();
    vi.mocked(updateThemeDraft).mockRejectedValueOnce(new ApiError("changed", 409));
    act(() => result.current.moveSection("a", 1));
    await pause(1300);
    expect(result.current.saveState).toBe("conflict");
    act(() => result.current.toggleSection("b"));
    await pause(3000);
    expect(saved()).toHaveLength(1);
    server = { ...server, revision: 9 };
    await act(() => result.current.keepMine());
    expect(result.current.saveState).toBe("saved");
    expect(saved()[1][1]).toMatchObject({ baseRevision: 9 });
  });

  it("asks before the page closes only when the last change could not be saved", async () => {
    const { result } = await open();
    const closes = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(closes()).toBe(false);
    vi.mocked(updateThemeDraft).mockRejectedValueOnce(new Error("offline"));
    act(() => result.current.moveSection("a", 1));
    await pause(1300);
    expect(result.current.saveState).toBe("error");
    expect(closes()).toBe(true);
  });

  it("saves the last change on the way out", async () => {
    const { result, unmount } = await open();
    act(() => result.current.moveSection("a", 1));
    unmount();
    await vi.advanceTimersByTimeAsync(10);
    expect(saved()).toHaveLength(1);
  });

  it("publishes what is on the screen, not the last saved draft", async () => {
    const { result } = await open();
    expect(result.current.unpublished).toBe(false);
    act(() => result.current.moveSection("a", 1));
    expect(result.current.unpublished).toBe(true);
    await act(() => result.current.publish());
    expect(saved()).toHaveLength(1);
    expect(publishTheme).toHaveBeenCalledWith(7, 4);
    expect(result.current.unpublished).toBe(false);
  });
});

describe("undo and redo", () => {
  it("goes back and forward, and a new change drops what was undone", async () => {
    const { result } = await open();
    act(() => result.current.moveSection("a", 1));
    act(() => result.current.toggleSection("b"));
    act(() => result.current.undo());
    expect(result.current.config!.sections.every((s) => s.visible)).toBe(true);
    expect(order(result.current.config)).toEqual(["b", "a"]);
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.redo());
    expect(result.current.config!.sections.find((s) => s.id === "b")!.visible).toBe(false);
    act(() => result.current.undo());
    act(() => result.current.removeSection("b"));
    expect(result.current.canRedo).toBe(false);
  });

  it("counts typing in one field as one step", async () => {
    const { result } = await open();
    for (const width of [10, 20, 30]) {
      act(() => result.current.change({ ...result.current.config!, globalSettings: { ...result.current.config!.globalSettings, logo: { desktopHeight: width } } } as never, "logo.desktopHeight"));
    }
    act(() => result.current.undo());
    expect(result.current.config!.globalSettings.logo).toEqual({});
    expect(result.current.canUndo).toBe(false);
  });

  it("keeps the open section open, unless undo removes it", async () => {
    const { result } = await open();
    act(() => result.current.select("a"));
    act(() => result.current.toggleSection("a"));
    act(() => result.current.undo());
    expect(result.current.view.node).toBe("a");
    act(() => result.current.addSection("newsletter"));
    expect(result.current.view.node).not.toBe("a");
    act(() => result.current.undo());
    expect(result.current.view.node).toBeNull();
  });

  it("asks before throwing the draft away, and undo brings it back", async () => {
    const { result } = await open();
    act(() => result.current.moveSection("a", 1));
    vi.mocked(confirmDialog).mockResolvedValueOnce(false);
    await act(() => result.current.discard());
    expect(order(result.current.config)).toEqual(["b", "a"]);
    vi.mocked(confirmDialog).mockResolvedValueOnce(true);
    await act(() => result.current.discard());
    expect(order(result.current.config)).toEqual(["a", "b"]);
    expect(result.current.unpublished).toBe(false);
    act(() => result.current.undo());
    expect(order(result.current.config)).toEqual(["b", "a"]);
  });
});

describe("opening a theme", () => {
  const older = { images: [{ url: "/old.png" }], heroText: "Hello" } as unknown as ThemeSettings;

  it("does not count what is carried over from the older look as a change", async () => {
    vi.mocked(getTheme).mockResolvedValue(older);
    server = { ...server, isPublished: false, publishedConfig: null } as Theme;
    const { result } = await open();
    expect(result.current.config!.sections[0].settings.bannerImages).toEqual(older.images);
    expect(result.current.canUndo).toBe(false);
    await pause(3000);
    expect(saved()).toHaveLength(0);
  });

  it("never puts old photos into a theme that is or was live", () => {
    expect(carryOver(server, older).sections[0].settings.bannerImages).toBeUndefined();
  });

  it("compares saved and shown settings whatever the order of their keys", () => {
    expect(stable({ a: 1, b: { c: 2, d: undefined } })).toBe(stable({ b: { c: 2 }, a: 1 }));
    expect(stable([1, 2])).not.toBe(stable([2, 1]));
  });

  it("opens the part that the address names", async () => {
    const heading = config.sections[0].blocks[0].id;
    window.history.replaceState(null, "", `/theme/7/builder?panel=sections&node=${heading}`);
    const { result } = await open();
    expect(result.current.view).toMatchObject({ tab: "sections", node: "a", part: heading });
  });

  it("closes on Back even when the preview takes the browser's step and reports in between", async () => {
    const { result } = await open();
    act(() => result.current.openPage("product"));
    const step = vi.spyOn(window.history, "back").mockImplementation(() => undefined); // it went to a page inside the preview
    const again = result.current.view;
    act(() => result.current.openPart(null)); // a preview page that has loaded says "nothing is selected"
    expect(result.current.view).toBe(again);
    act(() => result.current.back());
    act(() => result.current.openPart("x")); // and something about the same page changed meanwhile
    await pause(200);
    expect(step).toHaveBeenCalledOnce();
    expect(result.current.view.page).toBeNull();
    step.mockRestore();
  });

  it("keeps what was opened right after Back, however late the browser gets there", async () => {
    const { result } = await open();
    act(() => result.current.openPage("product"));
    const step = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    act(() => result.current.back());
    expect(result.current.view.page).toBeNull(); // at once
    act(() => result.current.openPage("product")); // the same page again, before the browser answered
    await pause(200);
    expect(result.current.view.page).toBe("product");
    act(() => {
      window.history.replaceState(null, "", "/theme/7/builder?panel=design");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.view.page).toBe("product");
    expect(window.location.search).toContain("open=product");
    // The next one is the person's own, and it closes the page.
    act(() => {
      window.history.replaceState(null, "", "/theme/7/builder?panel=design");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.view.page).toBeNull();
    step.mockRestore();
  });
});
