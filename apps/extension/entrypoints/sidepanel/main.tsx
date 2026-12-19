import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/fonts";
import { installCrashReporter, reportViaBackground } from "../../src/crash";
import "../../src/styles/tokens.css";
import "./sidepanel.css";
import { App } from "./App";
import { setChangeListener } from "../../src/library/repo";

// Edits made here (notes, folders, deletes) tell the background, which syncs them a moment later.
setChangeListener(() => void chrome.runtime.sendMessage({ type: "circle/changed" }).catch(() => undefined));

installCrashReporter("sidepanel", reportViaBackground);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
