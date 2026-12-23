import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoginPage from "./page";
import { ApiError } from "@/lib/api";

const login = vi.fn();

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ login }),
}));

function renderPage() {
  return render(<LoginPage />);
}

// expectedMessage defaults to the credential-error copy since that's what
// every pre-existing test in this file (all mocking a generic "Invalid
// credentials" Error) already expects to land on.
async function submitFailedLogin(expectedMessage = "Incorrect login or password.") {
  const user = userEvent.setup();
  renderPage();
  await user.type(screen.getByLabelText("Email or phone"), "shop@example.com");
  await user.type(screen.getByLabelText("Password"), "wrong-password");
  await user.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(screen.getByText(expectedMessage)).toBeInTheDocument());
  return user;
}

describe("LoginPage — error state", () => {
  it("shows the inline error message below the password field on a failed submit", async () => {
    login.mockRejectedValueOnce(new Error("Invalid credentials"));
    await submitFailedLogin();

    // Message text is the fixed copy, not whatever the API happened to say.
    expect(screen.getByText("Incorrect login or password.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Incorrect login or password.");
  });

  it("applies the error border styling to both the email and password inputs", async () => {
    login.mockRejectedValueOnce(new Error("Invalid credentials"));
    await submitFailedLogin();

    const emailInput = screen.getByLabelText("Email or phone");
    const passwordInput = screen.getByLabelText("Password");
    expect(emailInput.className).toContain("border-red-600");
    expect(passwordInput.className).toContain("border-2");
    expect(passwordInput.className).toContain("border-red-600");
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(passwordInput).toHaveAttribute("aria-invalid", "true");
  });

  it("clears the error when the user starts typing in the email field", async () => {
    login.mockRejectedValueOnce(new Error("Invalid credentials"));
    const user = await submitFailedLogin();

    await user.type(screen.getByLabelText("Email or phone"), "x");
    expect(screen.queryByText("Incorrect login or password.")).not.toBeInTheDocument();
  });

  it("clears the error when the user starts typing in the password field", async () => {
    login.mockRejectedValueOnce(new Error("Invalid credentials"));
    const user = await submitFailedLogin();

    await user.type(screen.getByLabelText("Password"), "x");
    expect(screen.queryByText("Incorrect login or password.")).not.toBeInTheDocument();
  });

  it("shows no error state before any submit attempt", () => {
    renderPage();
    expect(screen.queryByText("Incorrect login or password.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email or phone")).not.toHaveAttribute("aria-invalid");
  });
});

describe("LoginPage — error message by failure type", () => {
  it("401 → \"Incorrect login or password.\"", async () => {
    login.mockRejectedValueOnce(new ApiError("Unauthorized", 401));
    await submitFailedLogin("Incorrect login or password.");
  });

  it("429 → \"Too many attempts. Please wait a moment.\"", async () => {
    login.mockRejectedValueOnce(new ApiError("Too Many Requests", 429));
    await submitFailedLogin("Too many attempts. Please wait a moment.");
  });

  it("423 → \"Account locked. Please reset your password.\"", async () => {
    login.mockRejectedValueOnce(new ApiError("Account is locked", 423));
    await submitFailedLogin("Account locked. Please reset your password.");
  });

  it("any other error → \"Something went wrong. Please try again.\"", async () => {
    login.mockRejectedValueOnce(new ApiError("Internal error", 500));
    await submitFailedLogin("Something went wrong. Please try again.");
  });

  // A CSRF failure on the login POST (a stale session cookie in the jar,
  // see backend common/csrf.ts) comes back as 403 "invalid csrf token".
  // It must NOT be shown as a credential error just because the message
  // contains "invalid" — a real status wins over substring matching.
  it("403 → \"Something went wrong.\", not the credential error", async () => {
    login.mockRejectedValueOnce(new ApiError("invalid csrf token", 403));
    await submitFailedLogin("Something went wrong. Please try again.");
  });

  it("falls back to message-substring matching for a non-ApiError rejection", async () => {
    login.mockRejectedValueOnce(new Error("Too many login attempts, rate limited"));
    await submitFailedLogin("Too many attempts. Please wait a moment.");
  });
});

describe("LoginPage: one phone at several shops", () => {
  it("asks which shop after the password, then signs in to that one", async () => {
    login.mockReset();
    login.mockResolvedValueOnce({
      shops: [
        { shopId: 3, name: "Petals", role: "rider" },
        { shopId: 8, name: "Bloom", role: "cashier" },
      ],
    });
    login.mockResolvedValueOnce(null);
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText("Email or phone"), "0501234567");
    await user.type(screen.getByLabelText("Password"), "a-long-password");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    await user.click(await screen.findByRole("button", { name: /Bloom/ }));
    expect(login).toHaveBeenLastCalledWith("0501234567", "a-long-password", 8);
  });

  it("says a switched-off account is switched off (only ever after the right password)", async () => {
    login.mockReset();
    login.mockRejectedValueOnce(new ApiError("This account is switched off. Ask your shop to switch it on.", 403));
    await submitFailedLogin("This account is switched off. Ask your shop to switch it on.");
  });
});
