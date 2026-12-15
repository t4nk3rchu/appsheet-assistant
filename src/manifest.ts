// src/manifest.ts
type Target = "firefox" | "chrome";

export function buildManifest(target: Target) {
  const base: any = {
    manifest_version: 3,
    // NB: add-on name must not contain "Firefox"/"Mozilla" (AMO trademark rule).
    name: "AppSheet Copilot",
    version: "1.5.0",
    // Max 132 chars (manifest schema) — longer fails the build.
    description: "AI assistant for the AppSheet editor: build columns, views and actions with Claude Code, Gemini or your own API key.",
    icons: { "48": "icons/icon48.png", "128": "icons/icon128.png" },
    // No default_popup: clicking the toolbar icon toggles the sidebar / side
    // panel instead (wired in src/background/index.ts).
    action: { default_title: "AppSheet Assistant", default_icon: { "48": "icons/icon48.png" } },
    options_ui: { page: "src/popup/index.html", open_in_tab: true },
    permissions: ["storage", "declarativeNetRequestWithHostAccess"],
    host_permissions: [
      "https://www.appsheet.com/*",
      "https://generativelanguage.googleapis.com/*",
      "https://api.deepseek.com/*",
      "https://api.anthropic.com/*",
      "https://gemini.google.com/*",
    ],
    content_scripts: [
      {
        matches: ["https://www.appsheet.com/template/*", "https://www.appsheet.com/Template/*"],
        js: ["src/content/index.ts"],
        run_at: "document_idle",
      },
      {
        matches: ["https://www.appsheet.com/template/*", "https://www.appsheet.com/Template/*"],
        js: ["src/content/bridge.ts"],
        world: "MAIN",
        run_at: "document_idle",
      },
      {
        matches: ["https://gemini.google.com/*"],
        js: ["src/content/gemini-driver.ts"],
        run_at: "document_idle",
      },
      {
        matches: ["https://gemini.google.com/*"],
        js: ["src/content/gemini-sniffer.ts"],
        world: "MAIN",
        run_at: "document_start",
      },
    ],
    web_accessible_resources: [
      { resources: ["icons/*"], matches: ["https://www.appsheet.com/*"] },
    ],
  };

  if (target === "firefox") {
    // Required by Firefox/Zen MV3 to query/open tabs in a specific container (cookieStoreId).
    base.permissions.push("cookies");
    base.sidebar_action = {
      default_title: "AppSheet Assistant",
      default_panel: "src/sidebar/index.html",
      default_icon: { "48": "icons/icon48.png" },
    };
    // Firefox-native sidebar toggle shortcut — no page-level key interception.
    base.commands = {
      _execute_sidebar_action: {
        suggested_key: { default: "Alt+A" },
        description: "Toggle the AppSheet Assistant sidebar",
      },
    };
    base.background = { scripts: ["src/background/index.ts"] };
    // Firefox's default MV3 extension-page CSP adds upgrade-insecure-requests,
    // which rewrites the sidebar's ws://127.0.0.1 (local coding-agent helper) to
    // wss:// and breaks it. Same policy minus that directive.
    base.content_security_policy = { extension_pages: "script-src 'self';" };
    base.browser_specific_settings = {
      gecko: {
        // 142.0: floor for data_collection_permissions on both desktop (140+)
        // and Android (142+); also >= 128 that world:"MAIN" needs.
        id: "appsheet-copilot@t4nk3rchu.github.io",
        strict_min_version: "142.0",
        // Self-hosted updates (unlisted AMO signing): Firefox polls this file; each
        // release attaches an updates.json for itself, so "latest" is always current.
        update_url: "https://github.com/t4nk3rchu/appsheet-assistant/releases/latest/download/updates.json",
        // Data-collection disclosure. The AI-generation feature (optional)
        // transmits the open app's structure + your prompt to the AI provider you
        // configure, OR to your own logged-in Gemini Web session. Everything else
        // stays on-device.
        // NOTE: verify this matches your intended disclosure in the AMO form.
        data_collection_permissions: { required: ["websiteContent"] },
      },
    };
  } else {
    base.side_panel = { default_path: "src/sidebar/index.html" };
    base.permissions.push("sidePanel");
    base.background = { service_worker: "src/background/index.ts" };
  }
  return base;
}
