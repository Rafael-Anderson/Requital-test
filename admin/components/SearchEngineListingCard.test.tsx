import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";
import SearchEngineListingCard, { previewText } from "./SearchEngineListingCard";

describe("previewText", () => {
  it("falls back to the name and description when nothing is typed", () => {
    expect(previewText({ title: " ", description: "" }, { title: "Red Roses", description: "Fresh  roses" })).toEqual({
      title: "Red Roses",
      description: "Fresh roses",
    });
  });
  it("prefers the typed text and cuts long text for the preview only", () => {
    const long = "x".repeat(200);
    const out = previewText({ title: long, description: long }, { title: "a", description: "b" });
    expect(out.title).toHaveLength(70);
    expect(out.description).toHaveLength(160);
  });
});

function Harness(props: { published?: boolean }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [handle, setHandle] = useState("red-roses");
  const [redirect, setRedirect] = useState(true);
  return (
    <SearchEngineListingCard
      title={title}
      onTitleChange={setTitle}
      description={description}
      onDescriptionChange={setDescription}
      fallbackTitle="Red Roses"
      fallbackDescription="Fresh roses from the farm"
      baseUrl="https://shop.example"
      handle={{
        value: handle,
        onChange: setHandle,
        prefix: "products/",
        redirect:
          props.published && handle !== "red-roses"
            ? { checked: redirect, onChange: setRedirect, fromPath: "/products/red-roses" }
            : undefined,
      }}
    />
  );
}

describe("SearchEngineListingCard", () => {
  it("shows the Google-style preview with the real URL while collapsed", () => {
    render(<Harness />);
    const preview = screen.getByTestId("seo-preview");
    expect(preview.textContent).toContain("https://shop.example/products/red-roses");
    expect(preview.textContent).toContain("Red Roses");
    expect(preview.textContent).toContain("Fresh roses from the farm");
    expect(screen.queryByLabelText("Page title")).toBeNull();
  });

  it("counts characters and warns past the limit without blocking", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Edit search engine listing" }));
    const title = screen.getByLabelText("Page title") as HTMLInputElement;
    expect(screen.getByText("0 of 70 characters used")).toBeTruthy();
    fireEvent.change(title, { target: { value: "y".repeat(75) } });
    expect(screen.getByText(/75 of 70 characters used\. Search engines may cut off the rest\./)).toBeTruthy();
    expect(title.value).toHaveLength(75);
    fireEvent.change(screen.getByLabelText("Meta description"), { target: { value: "z".repeat(10) } });
    expect(screen.getByText("10 of 160 characters used")).toBeTruthy();
  });

  it("updates the full URL live and offers the redirect box only for a published product whose handle changed", () => {
    const { unmount } = render(<Harness published />);
    fireEvent.click(screen.getByRole("button", { name: "Edit search engine listing" }));
    expect(screen.queryByLabelText("Create a URL redirect from the old handle")).toBeNull();
    fireEvent.change(screen.getByLabelText("URL handle"), { target: { value: "Rose Box" } });
    expect(screen.getAllByText("https://shop.example/products/rose-box").length).toBeGreaterThan(0);
    const box = screen.getByLabelText("Create a URL redirect from the old handle") as HTMLInputElement;
    expect(box.checked).toBe(true);
    unmount();
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Edit search engine listing" }));
    fireEvent.change(screen.getByLabelText("URL handle"), { target: { value: "other" } });
    expect(screen.queryByLabelText("Create a URL redirect from the old handle")).toBeNull();
  });

  it("offers the suggested handle when the typed one is taken", () => {
    const onChange = vi.fn();
    render(
      <SearchEngineListingCard
        title=""
        onTitleChange={() => {}}
        description=""
        onDescriptionChange={() => {}}
        fallbackTitle="Roses"
        fallbackDescription=""
        baseUrl="https://shop.example"
        handle={{ value: "roses", onChange, prefix: "products/", status: { kind: "taken", suggestion: "roses-2" }, onUseSuggestion: onChange }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit search engine listing" }));
    fireEvent.click(screen.getByRole("button", { name: "Use roses-2" }));
    expect(onChange).toHaveBeenCalledWith("roses-2");
  });
});
