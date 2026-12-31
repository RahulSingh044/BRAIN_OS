import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "BrainOS Browser",
    description: "Browser activity and context collector for BrainOS",
    version: "2.0.0",

    permissions: ["tabs", "storage", "webNavigation", "alarms"],

    host_permissions: ["http://127.0.0.1:3456/*"],
  },
});
