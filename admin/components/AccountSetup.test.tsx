import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AccountSetup from "./AccountSetup";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const signupMock = vi.fn();
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ signup: signupMock }),
}));

type User = ReturnType<typeof userEvent.setup>;

async function fillYou(user: User) {
  await user.type(screen.getByLabelText("First name"), "Jane");
  await user.type(screen.getByLabelText("Email"), "jane@example.com");
  await user.type(screen.getByLabelText("Phone number"), "0501234567");
  await user.type(screen.getByLabelText("Password"), "Password1!");
  await user.click(screen.getByRole("button", { name: "Next" }));
}

beforeEach(() => {
  signupMock.mockReset();
  push.mockReset();
});

describe("sign-up", () => {
  it("asks for the person first, then the shop, and nothing a new owner cannot answer", async () => {
    const user = userEvent.setup();
    render(<AccountSetup />);
    expect(screen.getByText("Step 1 of 2: You")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    await fillYou(user);
    expect(screen.getByText("Step 2 of 2: Your shop")).toBeInTheDocument();
    for (const gone of [/TRN|registry/i, /business type/i, /branches/i, /operating model/i, /custom domain/i, /advanced/i]) expect(screen.queryByText(gone)).not.toBeInTheDocument();
  });

  it("says what is missing beside the field and puts the cursor in the first one", async () => {
    const user = userEvent.setup();
    render(<AccountSetup />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("First name is required")).toBeInTheDocument();
    expect(screen.getByText("Email is required")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("First name")).toHaveFocus());
  });

  it("clears an error as soon as it is fixed", async () => {
    const user = userEvent.setup();
    render(<AccountSetup />);
    const email = screen.getByLabelText("Email");
    await user.type(email, "not-an-email");
    await user.tab();
    const said = "Enter a valid email (e.g., name@example.com)";
    expect(screen.getByText(said)).toBeInTheDocument();
    await user.type(email, "@example.com");
    await waitFor(() => expect(screen.queryByText(said)).not.toBeInTheDocument());
  });

  it("mentions the longest password only when one is too long", async () => {
    const user = userEvent.setup();
    render(<AccountSetup />);
    const password = screen.getByLabelText("Password");
    await user.type(password, "correct horse battery");
    await waitFor(() => expect(screen.getByText("At least 8 characters").className).toMatch(/text-green/));
    expect(screen.queryByText(/bytes|too long/i)).not.toBeInTheDocument();
    await user.click(password);
    await user.paste("x".repeat(80));
    expect(screen.getByText("Too long. Use a shorter one.")).toBeInTheDocument();
  });

  it("fills in the web address from the shop name, keeps the first step when going back, and opens Home", async () => {
    const user = userEvent.setup();
    signupMock.mockResolvedValue({});
    render(<AccountSetup />);
    await fillYou(user);
    await user.type(screen.getByLabelText("Shop name"), "Jane's Flowers");
    expect(screen.getByLabelText("Web address")).toHaveValue("jane-s-flowers");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("First name")).toHaveValue("Jane");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Create my shop" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(signupMock).toHaveBeenCalledWith({
      name: "Jane",
      email: "jane@example.com",
      password: "Password1!",
      phone: "+971501234567",
      shopName: "Jane's Flowers",
      subdomain: "jane-s-flowers",
      country: "United Arab Emirates",
    });
  });

  it("shows the server's reason on the page and keeps everything typed", async () => {
    const user = userEvent.setup();
    signupMock.mockRejectedValue(new Error("Email already in use"));
    render(<AccountSetup />);
    await fillYou(user);
    await user.type(screen.getByLabelText("Shop name"), "Jane's Flowers");
    await user.click(screen.getByRole("button", { name: "Create my shop" }));
    expect(await screen.findByText("Email already in use")).toBeInTheDocument();
    expect(screen.getByLabelText("Shop name")).toHaveValue("Jane's Flowers");
    expect(push).not.toHaveBeenCalled();
  });
});
