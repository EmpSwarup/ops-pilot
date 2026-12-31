import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";
import RegisterPage from "@/app/register/page";
import { ApiError } from "@/lib/api";

const mockReplace = vi.fn();
const mockLogin = vi.fn();
const mockRegister = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    login: mockLogin,
    register: mockRegister,
    isAuthenticated: false,
    isLoading: false,
  }),
}));

describe("Auth forms Zod validation and error rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates login fields with Zod before submitting", async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.type(screen.getByLabelText(/work email/i), "not-an-email");
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(await screen.findByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/password is required/i)).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("renders structured backend ApiError with request_id on login failure", async () => {
    const user = userEvent.setup();
    mockLogin.mockRejectedValueOnce(
      new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password", "req_test_123")
    );

    render(<LoginPage />);

    await user.type(screen.getByLabelText(/work email/i), "dev@opspilot.io");
    await user.type(screen.getByLabelText(/password/i), "wrongpass123");
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument();
    expect(screen.getByText(/request id: req_test_123/i)).toBeInTheDocument();
  });

  it("validates register fields with Zod and submits clean payload", async () => {
    const user = userEvent.setup();
    mockRegister.mockResolvedValueOnce(undefined);

    render(<RegisterPage />);

    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      await screen.findByText(/full name must be at least 2 characters/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(
      screen.getByText(/password must be at least 8 characters/i)
    ).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/full name/i), "Alex Rivera");
    await user.type(screen.getByLabelText(/work email/i), "alex@opspilot.io");
    await user.type(screen.getByLabelText(/^password/i), "supersecret123");
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        full_name: "Alex Rivera",
        email: "alex@opspilot.io",
        password: "supersecret123",
      });
    });
    expect(mockReplace).toHaveBeenCalledWith("/dashboard");
  });

  it("renders backend conflict error on register failure", async () => {
    const user = userEvent.setup();
    mockRegister.mockRejectedValueOnce(
      new ApiError(409, "EMAIL_EXISTS", "An account with this email already exists", "req_dup_42")
    );

    render(<RegisterPage />);

    await user.type(screen.getByLabelText(/full name/i), "Alex Rivera");
    await user.type(screen.getByLabelText(/work email/i), "alex@opspilot.io");
    await user.type(screen.getByLabelText(/^password/i), "supersecret123");
    await user.click(screen.getByRole("button", { name: /create account/i }));

    expect(
      await screen.findByText(/an account with this email already exists/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/request id: req_dup_42/i)).toBeInTheDocument();
  });
});
