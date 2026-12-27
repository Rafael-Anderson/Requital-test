import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { suspendShop } from "@/lib/platform-api";
import ConfirmItsYou from "./ConfirmItsYou";

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const needed = (method: string) =>
  reply(403, { statusCode: 403, code: "step_up_required", message: "Confirm", details: { method } });

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const called = () => fetchMock.mock.calls.map((c) => String(c[0]).replace(/^https?:\/\/[^/]+/, ""));

describe("ConfirmItsYou", () => {
  it("asks for the code, shows a wrong one, then sends the action again", async () => {
    fetchMock
      .mockResolvedValueOnce(needed("code"))
      .mockResolvedValueOnce(reply(400, { message: "That code is not right." }))
      .mockResolvedValueOnce(reply(201, { success: true }))
      .mockResolvedValueOnce(reply(201, { id: 5, status: "suspended" }));
    render(<ConfirmItsYou />);
    const done = suspendShop(5);
    const field = await screen.findByLabelText(/Two-factor code/);
    await userEvent.type(field, "000000");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("That code is not right.")).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "123456");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await expect(done).resolves.toMatchObject({ status: "suspended" });
    expect(called()).toEqual([
      "/platform-admin/shops/5/suspend",
      "/platform-auth/step-up",
      "/platform-auth/step-up",
      "/platform-admin/shops/5/suspend",
    ]);
  });

  it("changes nothing when cancelled", async () => {
    fetchMock.mockResolvedValueOnce(needed("password"));
    render(<ConfirmItsYou />);
    const done = suspendShop(5).catch((e: Error) => e.message);
    expect(await screen.findByLabelText(/Password/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await done).toBe("Cancelled. Nothing was changed.");
    await waitFor(() => expect(called()).toHaveLength(1));
  });
});
