import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Shop, ThemeConfig } from "@/lib/types";
import type { ThemeEditorState } from "@/lib/useThemeEditor";
import PreviewFrame, { previewGeometry } from "./PreviewFrame";

vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), getThemePreviewToken: vi.fn(async () => ({ previewToken: "tok" })) }));
vi.mock("@/lib/theme/preview-url", () => ({ previewUrl: () => "http://shop.test/s?preview=true" }));

const config = { sections: [{ id: "a", type: "hero", order: 0 }, { id: "b", type: "rich_text", order: 1 }, { id: "c", type: "brands", order: 2 }] } as unknown as ThemeConfig;

function editor(over: Partial<ThemeEditorState> = {}): ThemeEditorState {
  return {
    theme: { id: 7 }, shown: config, current: () => config, view: { tab: "sections", node: null, part: null, page: null }, device: "desktop", previewKey: 0, previewPath: "", isDragging: false, proposal: null,
    select: vi.fn(), openPage: vi.fn(), openPart: vi.fn(), orderSections: vi.fn(), orderParts: vi.fn(), ...over,
  } as unknown as ThemeEditorState;
}

async function mount(ed: ThemeEditorState) {
  const view = render(<PreviewFrame editor={ed} shop={{} as Shop} />);
  const frame = (await screen.findByTitle("Your shop")) as HTMLIFrameElement;
  // The frame is on the page a moment before the effect that listens to it has run.
  await act(async () => {});
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  const say = (data: unknown, origin = "http://shop.test", source: unknown = frame.contentWindow) =>
    act(() => void window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window })));
  return { ...view, post, say };
}

describe("PreviewFrame", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lays a computer page out at computer width and scales it into the space", () => {
    expect(previewGeometry({ width: 672, height: 432 }, "desktop")).toMatchObject({ frameWidth: 1280, scale: 0.5, cardWidth: 640, frameHeight: 800 });
    expect(previewGeometry({ width: 1632, height: 832 }, "desktop")).toMatchObject({ frameWidth: 1600, scale: 1 });
    expect(previewGeometry({ width: 1200, height: 832 }, "mobile")).toMatchObject({ frameWidth: 390, scale: 1, cardWidth: 390 });
  });

  it("answers the shop as soon as it listens, and sends a change at once", async () => {
    const { post, say, rerender } = await mount(editor());
    say({ type: "preview-selection-request" });
    expect(post).toHaveBeenCalledWith({ type: "theme-config-update", config }, "http://shop.test");
    const next = { ...config, sections: [] } as unknown as ThemeConfig;
    rerender(<PreviewFrame editor={editor({ shown: next })} shop={{} as Shop} />);
    await waitFor(() => expect(post).toHaveBeenCalledWith({ type: "theme-config-update", config: next }, "http://shop.test"), { timeout: 300 });
  });

  it("listens to the shop and to nobody else", async () => {
    const ed = editor();
    const { say } = await mount(ed);
    say({ type: "theme-section-selected", sectionId: "b" }, "http://evil.test");
    say({ type: "theme-section-selected", sectionId: "b" }, "http://shop.test", window);
    expect(ed.select).not.toHaveBeenCalled();
    say({ type: "theme-section-selected", sectionId: "b" });
    expect(ed.select).toHaveBeenCalledWith("b");
    say({ type: "element-selected", elementId: "__product-cards__" });
    expect(ed.openPage).toHaveBeenCalledWith("cards");
  });

  it("moves a dragged section to where it was dropped", async () => {
    const ed = editor();
    const { say } = await mount(ed);
    say({ type: "element-moved", kind: "section", sectionId: "a", targetSectionId: "c", before: false });
    expect(ed.orderSections).toHaveBeenCalledWith(["b", "c", "a"]);
  });

  it("changes nothing while a template is only being looked at", async () => {
    const ed = editor({ proposal: { kind: "template", key: "bloom", title: "Bloom", config } });
    const { say } = await mount(ed);
    say({ type: "theme-section-selected", sectionId: "b" });
    say({ type: "element-moved", kind: "section", sectionId: "a", targetSectionId: "c", before: false });
    expect(ed.select).not.toHaveBeenCalled();
    expect(ed.orderSections).not.toHaveBeenCalled();
  });
});
