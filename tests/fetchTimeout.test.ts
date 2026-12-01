import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout, isTimeout } from "@/lib/fetchTimeout";

afterEach(() => vi.unstubAllGlobals());

describe("fetchWithTimeout", () => {
  it("ends a hung request with a timeout error the form can show and retry from", async () => {
    vi.stubGlobal("fetch", (_u: unknown, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason))));
    const err = await fetchWithTimeout("/x", {}, 20).catch((e) => e);
    expect(isTimeout(err)).toBe(true);
  });
  it("passes a normal answer through", async () => {
    vi.stubGlobal("fetch", async () => new Response("ok"));
    expect(await (await fetchWithTimeout("/x")).text()).toBe("ok");
  });
  it("does not call other errors a timeout", () => {
    expect(isTimeout(new TypeError("Failed to fetch"))).toBe(false);
  });
});
