// tests/manifest.test.ts
import { describe, it, expect } from "vitest";
import { buildManifest } from "../src/manifest";

describe("buildManifest", () => {
  it("firefox target uses background.scripts, cookies permission, and gecko id", () => {
    const m = buildManifest("firefox") as any;
    expect(m.permissions).toContain("cookies");
    expect(m.background.scripts).toEqual(["src/background/index.ts"]);
    expect(m.background.service_worker).toBeUndefined();
    expect(m.browser_specific_settings.gecko.id).toBe("appsheet-copilot@t4nk3rchu.github.io");
    expect(m.browser_specific_settings.gecko.strict_min_version).toBe("142.0");
    // AMO rejects Firefox/Mozilla trademarks in the name.
    expect(m.name).not.toContain("Firefox");
    expect(m.browser_specific_settings.gecko.data_collection_permissions.required).toContain("websiteContent");
  });
  it("firefox CSP allows the sidebar's ws://127.0.0.1 connection (no upgrade-insecure-requests)", () => {
    const m = buildManifest("firefox") as any;
    expect(m.content_security_policy.extension_pages).toContain("script-src 'self'");
    expect(m.content_security_policy.extension_pages).not.toContain("upgrade-insecure-requests");
  });
  it("firefox self-update URL points at the latest GitHub Release's updates.json", () => {
    const m = buildManifest("firefox") as any;
    expect(m.browser_specific_settings.gecko.update_url).toBe(
      "https://github.com/t4nk3rchu/appsheet-assistant/releases/latest/download/updates.json",
    );
  });
  it("chrome target uses service_worker, no gecko settings or cookies permission", () => {
    const m = buildManifest("chrome") as any;
    expect(m.permissions).not.toContain("cookies");
    expect(m.background.service_worker).toBe("src/background/index.ts");
    expect(m.background.scripts).toBeUndefined();
    expect(m.browser_specific_settings).toBeUndefined();
    expect(m.name).not.toContain("(Firefox)");
  });
  it("no longer touches claude.ai", () => {
    const m = buildManifest("firefox") as any;
    expect(m.host_permissions).not.toContain("https://claude.ai/*");
    expect(m.content_scripts.flatMap((c: any) => c.matches)).not.toContain("https://claude.ai/*");
  });
  it("both declare the MAIN-world content script and host permissions for v1 providers", () => {
    for (const t of ["firefox", "chrome"] as const) {
      const m = buildManifest(t) as any;
      expect(m.permissions).toContain("declarativeNetRequestWithHostAccess");
      const worlds = m.content_scripts.map((c: any) => c.world);
      expect(worlds).toContain("MAIN");
      expect(m.host_permissions).toEqual(
        expect.arrayContaining([
          "https://www.appsheet.com/*",
          "https://generativelanguage.googleapis.com/*",
          "https://api.deepseek.com/*",
        ]),
      );
    }
  });
});
