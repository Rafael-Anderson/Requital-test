import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/Toast";
import type { OrderDeliveryPhoto } from "@/lib/types";
import DeliveryPhotoCard from "./DeliveryPhotoCard";

vi.mock("@/lib/api", () => {
  class ApiError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  }
  return {
    API_URL: "http://api.test",
    ApiError,
    getOrderDeliveryPhoto: vi.fn(),
    getDeliveryPhotoBlob: vi.fn(),
    setOrderDeliveryPhotoHidden: vi.fn(),
  };
});
import { ApiError, getDeliveryPhotoBlob, getOrderDeliveryPhoto, setOrderDeliveryPhotoHidden } from "@/lib/api";

const photo = (over: Partial<OrderDeliveryPhoto> = {}): OrderDeliveryPhoto => ({
  runId: 7,
  stopId: 5,
  takenAt: "2026-12-20T10:15:00.000Z",
  driverName: "Omar",
  stopStatus: "delivered",
  hidden: false,
  shopSends: true,
  customerSees: true,
  ...over,
});

const show = () =>
  render(
    <ToastProvider>
      <DeliveryPhotoCard orderId={42} />
    </ToastProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:photo", revokeObjectURL: vi.fn() }));
  vi.mocked(getDeliveryPhotoBlob).mockResolvedValue(new Blob(["x"]));
});
afterEach(cleanup);

describe("DeliveryPhotoCard", () => {
  it("shows the photo, its time and the driver", async () => {
    vi.mocked(getOrderDeliveryPhoto).mockResolvedValue({ photo: photo() });
    show();
    expect(await screen.findByAltText("Photo taken by the driver at delivery")).toHaveAttribute("src", "blob:photo");
    expect(getDeliveryPhotoBlob).toHaveBeenCalledWith(7, 5);
    expect(screen.getByText("Omar")).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    expect(screen.getByText("The customer can see this photo on their order page.")).toBeInTheDocument();
  });

  it("hides it from the customer and shows it again", async () => {
    const user = userEvent.setup();
    vi.mocked(getOrderDeliveryPhoto).mockResolvedValue({ photo: photo() });
    vi.mocked(setOrderDeliveryPhotoHidden)
      .mockResolvedValueOnce({ photo: photo({ hidden: true, customerSees: false }) })
      .mockResolvedValueOnce({ photo: photo() });
    show();
    await user.click(await screen.findByRole("button", { name: "Hide from customer" }));
    expect(setOrderDeliveryPhotoHidden).toHaveBeenLastCalledWith(42, true);
    expect(await screen.findByText("Hidden from the customer.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show to customer" }));
    expect(setOrderDeliveryPhotoHidden).toHaveBeenLastCalledWith(42, false);
  });

  it("says only the team sees it, with nothing to hide, while the setting is off", async () => {
    vi.mocked(getOrderDeliveryPhoto).mockResolvedValue({ photo: photo({ shopSends: false, customerSees: false }) });
    show();
    expect(await screen.findByText(/Only your team can see this photo/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders nothing without a photo, or without permission", async () => {
    vi.mocked(getOrderDeliveryPhoto).mockResolvedValueOnce({ photo: null });
    show();
    await waitFor(() => expect(getOrderDeliveryPhoto).toHaveBeenCalled());
    expect(screen.queryByText("Delivery photo")).not.toBeInTheDocument();
    cleanup();
    vi.mocked(getOrderDeliveryPhoto).mockRejectedValueOnce(new ApiError("no", 403));
    show();
    await waitFor(() => expect(getOrderDeliveryPhoto).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Delivery photo")).not.toBeInTheDocument();
  });

  it("offers Try again when it could not be loaded", async () => {
    const user = userEvent.setup();
    vi.mocked(getOrderDeliveryPhoto).mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ photo: photo() });
    show();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Omar")).toBeInTheDocument();
  });
});
