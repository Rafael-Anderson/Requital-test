import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DeliveryAssignmentTag from "./DeliveryAssignmentTag";

describe("DeliveryAssignmentTag", () => {
  it("renders nothing without an assignment", () => {
    const { container } = render(<DeliveryAssignmentTag assignment={null} />);
    expect(container.firstChild).toBeNull();
  });

  it("is a single-line pill that truncates a long name and keeps the whole line for hover", () => {
    render(
      <DeliveryAssignmentTag
        assignment={{
          kind: "slider",
          status: "in_transit",
          riderFirstName: "Abdulrahmanalhashimiyousef",
          unknownStatus: null,
          failureReason: null,
          codCollectedBySlider: null,
        }}
      />,
    );
    const tag = screen.getByTestId("delivery-assignment-tag");
    expect(tag.className).toContain("whitespace-nowrap");
    expect(tag.className).toContain("max-w-[14rem]");
    expect(tag.querySelector(".truncate")?.textContent).toBe("Rider: Abdulrahmanalhashimiyousef · On the way");
    expect(tag.getAttribute("title")).toContain("Abdulrahmanalhashimiyousef");
    // Logical spacing only (RTL-safe): no physical margin/padding classes.
    expect(tag.className).not.toMatch(/\b(ml|mr|pl|pr)-/);
  });
});
