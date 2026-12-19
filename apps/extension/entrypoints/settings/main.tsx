import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/fonts";
import { installCrashReporter, reportViaBackground } from "../../src/crash";
import "../../src/styles/tokens.css";
import "./settings.css";
import { setChangeListener } from "../../src/library/repo";
import { App } from "./App";

// Changes made here (forgetting a fact, adding a site) reach the background, which syncs them.
setChangeListener(() => void chrome.runtime.sendMessage({ type: "circle/changed" }).catch(() => undefined));

installCrashReporter("settings", reportViaBackground);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
