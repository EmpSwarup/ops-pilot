import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  clearAccessToken,
  getAccessToken,
  projectsApi,
  setAccessToken,
} from "@/lib/api";

describe("Typed API client", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearAccessToken();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    clearAccessToken();
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent 401 refreshes into a single refresh request and replays", async () => {
    setAccessToken("expired-token");

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshCalls += 1;
        expect(init?.credentials).toBe("include");
        return new Response(
          JSON.stringify({ access_token: "fresh-token", token_type: "bearer" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (headers.Authorization === "Bearer expired-token") {
        return new Response(
          JSON.stringify({
            error: { code: "TOKEN_EXPIRED", message: "Expired", request_id: "req_1" },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      }

      expect(headers.Authorization).toBe("Bearer fresh-token");
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    global.fetch = fetchMock as typeof fetch;

    const [a, b] = await Promise.all([
      projectsApi.list("org-1"),
      projectsApi.list("org-2"),
    ]);

    expect(a).toEqual([]);
    expect(b).toEqual([]);
    expect(refreshCalls).toBe(1);
    expect(getAccessToken()).toBe("fresh-token");
  });

  it("parses RFC 7807-style backend error envelope into ApiError", async () => {
    setAccessToken("valid-token");

    global.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: "FORBIDDEN",
            message: "Admin role required",
            request_id: "req_99",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    await expect(projectsApi.create("org-1", { name: "api", platform: "python" })).rejects.toEqual(
      expect.objectContaining({
        name: "ApiError",
        status: 403,
        code: "FORBIDDEN",
        message: "Admin role required",
        requestId: "req_99",
      })
    );

    try {
      await projectsApi.create("org-1", { name: "api", platform: "python" });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
    }
  });
});
