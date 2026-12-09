import { afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

class MemoryStorage {
  private values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
  clear() {
    this.values.clear();
  }
}

const browser = Object.assign(new EventTarget(), {
  sessionStorage: new MemoryStorage(),
  localStorage: new MemoryStorage(),
  location: { pathname: "/", reload: () => {}, assign: () => {} },
});

let boundary: typeof import("../src/components/MochiErrorBoundary");
let api: typeof import("../src/lib/apiClient");
const originalFetch = globalThis.fetch;

describe("Mochi recovery helpers & apiClient resilience", () => {
  before(async () => {
    Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
    boundary = await import("../src/components/MochiErrorBoundary");
    api = await import("../src/lib/apiClient");
  });

  beforeEach(() => {
    browser.sessionStorage.clear();
    browser.localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("detects stale chunk & dynamic import errors without false positives", () => {
    assert.equal(
      boundary.isChunkLoadError(
        new TypeError("Failed to fetch dynamically imported module: https://app.example/assets/Chunk-123.js")
      ),
      true
    );
    const chunkErr = new Error("Loading chunk 14 failed.");
    chunkErr.name = "ChunkLoadError";
    assert.equal(boundary.isChunkLoadError(chunkErr), true);
    assert.equal(boundary.isChunkLoadError(new Error("Importing a module script failed.")), true);
    assert.equal(boundary.isChunkLoadError(new Error("error loading dynamically imported module")), true);
    assert.equal(boundary.isChunkLoadError(new Error("Unexpected validation error")), false);
    assert.equal(boundary.isChunkLoadError(null), false);
  });

  it("enforces the 15s sessionStorage cooldown to prevent chunk reload loops", () => {
    const t0 = 1_700_000_000_000;
    assert.equal(boundary.shouldAttemptChunkReload(t0), true);
    boundary.markChunkReloadAttempt(t0);
    assert.equal(browser.sessionStorage.getItem(boundary.CHUNK_RELOAD_STORAGE_KEY), String(t0));
    assert.equal(boundary.shouldAttemptChunkReload(t0 + 1_000), false);
    assert.equal(boundary.shouldAttemptChunkReload(t0 + 14_999), false);
    assert.equal(boundary.shouldAttemptChunkReload(t0 + 15_000), true);
  });

  it("formats non-PII support reference codes and sanitizes pathnames", () => {
    const fixedDate = new Date("2026-12-08T18:30:45Z");
    assert.equal(boundary.formatSafeErrorRef("workspace", fixedDate), "ERR-WORKSPACE-20261208-183045");
    assert.equal(boundary.formatSafeErrorRef("print", fixedDate), "ERR-PRINT-20261208-183045");
    assert.equal(boundary.sanitizePathname("/students/42/case-logs?uhid=999#section"), "/students/:id/case-logs");
    assert.equal(boundary.sanitizePathname("/academics/teaching-learning"), "/academics/teaching-learning");
  });

  it("sanitizes HTML 502/503/504 gateway responses without exposing <!DOCTYPE or HTML tags", () => {
    const html502 = "<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body><h1>Bad Gateway</h1></body></html>";
    const msg502 = api.sanitizeNonJsonErrorMessage(502, html502);
    assert.equal(msg502, api.GATEWAY_UNAVAILABLE_MESSAGE);
    assert.equal(/<!doctype|<html|<\/?[a-z]/i.test(msg502), false);

    const msg200Html = api.sanitizeNonJsonErrorMessage(200, "<!DOCTYPE html><html><body>SPA</body></html>");
    assert.equal(msg200Html, api.GATEWAY_UNAVAILABLE_MESSAGE);
  });

  it("retries idempotent GET requests on transient 503 and network TypeError up to recovery", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("<!DOCTYPE html><html><body>503 Service Unavailable</body></html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        });
      }
      if (calls === 2) {
        throw new TypeError("Failed to fetch");
      }
      return new Response(JSON.stringify({ ok: true, count: 3 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const result = await api.apiGet<{ ok: boolean; count: number }>("/api/summary-test");
    assert.equal(calls, 3);
    assert.deepEqual(result, { ok: true, count: 3 });
  });

  it("bounds GET retries to 2 attempts and throws a sanitized gateway message on persistent 503 HTML", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response("<!DOCTYPE html><html><body>503 Bad Gateway</body></html>", {
        status: 503,
        headers: { "content-type": "text/html" },
      });
    }) as typeof fetch;

    await assert.rejects(
      () => api.apiGet("/api/persistent-503"),
      (err: unknown) => {
        assert.ok(err instanceof api.ApiError);
        assert.equal(err.status, 503);
        assert.equal(err.message, api.GATEWAY_UNAVAILABLE_MESSAGE);
        assert.equal(/<!doctype|<html/i.test(err.message), false);
        return true;
      }
    );
    assert.equal(calls, 3);
  });

  it("sanitizes persistent offline TypeError('Failed to fetch') into calm NETWORK_UNAVAILABLE_MESSAGE", async () => {
    let getCalls = 0;
    globalThis.fetch = (async () => {
      getCalls += 1;
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;

    await assert.rejects(
      () => api.apiGet("/api/offline-get"),
      (err: unknown) => {
        assert.ok(err instanceof api.ApiError);
        assert.equal(err.status, 0);
        assert.equal(err.message, api.NETWORK_UNAVAILABLE_MESSAGE);
        assert.equal(/failed to fetch/i.test(err.message), false);
        return true;
      }
    );
    assert.equal(getCalls, 3);

    let postCalls = 0;
    globalThis.fetch = (async () => {
      postCalls += 1;
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;

    await assert.rejects(
      () => api.apiPost("/api/offline-post", { topic: "test" }),
      (err: unknown) => {
        assert.ok(err instanceof api.ApiError);
        assert.equal(err.status, 0);
        assert.equal(err.message, api.NETWORK_UNAVAILABLE_MESSAGE);
        return true;
      }
    );
    assert.equal(postCalls, 1);
  });

  it("never retries POST requests on 503 and never retries GET on 4xx responses", async () => {
    let postCalls = 0;
    globalThis.fetch = (async () => {
      postCalls += 1;
      return new Response("<!DOCTYPE html><html><body>503</body></html>", {
        status: 503,
        headers: { "content-type": "text/html" },
      });
    }) as typeof fetch;

    await assert.rejects(() => api.apiPost("/api/case-logs", { topic: "test" }), api.ApiError);
    assert.equal(postCalls, 1);

    for (const status of [400, 401, 404]) {
      let getCalls = 0;
      globalThis.fetch = (async () => {
        getCalls += 1;
        return new Response(JSON.stringify({ message: `Error ${status}` }), {
          status,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch;

      await assert.rejects(
        () => api.apiGet(`/api/client-error-${status}`),
        (err: unknown) => err instanceof api.ApiError && err.status === status
      );
      assert.equal(getCalls, 1, `GET should not retry HTTP ${status}`);
    }
  });

  it("honors AbortSignal during retry backoff without issuing extra fetches", async () => {
    let calls = 0;
    const controller = new AbortController();
    globalThis.fetch = (async () => {
      calls += 1;
      controller.abort();
      return new Response("Service Unavailable", {
        status: 503,
        headers: { "content-type": "text/plain" },
      });
    }) as typeof fetch;

    await assert.rejects(() => api.apiGet("/api/abort-test", { signal: controller.signal }));
    assert.equal(calls, 1);
  });
});
