import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  zip: {
    artifactTemplate: "circle-{{version}}-{{browser}}.zip",
  },
  manifest: {
    // The store listing's title. Chrome shows short_name where space is tight.
    name: "Circle: circle anything",
    short_name: "Circle",
    // The store summary (132 characters at most), kept in step with store/LISTING.md.
    description: "Hold Alt and circle anything on a page to explain it, draft a reply, add it to your calendar, copy it as a table or save it.",
    permissions: [
      "storage",
      "unlimitedStorage",
      "sidePanel",
      "alarms",
      "contextMenus",
      "scripting",
      "identity",
      "offscreen",
    ],
    // The Alt overlay has to work on any page the user chooses to circle.
    host_permissions: ["<all_urls>"],
    action: {
      default_title: "Circle (hold Alt on any page)",
    },
    side_panel: {
      default_path: "sidepanel.html",
    },
    // "What I know", Actions and shortcuts, Account and plan.
    options_ui: {
      page: "settings.html",
      open_in_tab: true,
    },
    commands: {
      "open-library": {
        suggested_key: { default: "Alt+Shift+L" },
        description: "Open the Circle Library",
      },
    },
  },
});
