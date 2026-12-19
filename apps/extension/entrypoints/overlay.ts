import { ActionSession } from "../src/actions/session";
import { Controller } from "../src/overlay/controller";
import { VoiceSession } from "../src/voice/voice";
import { installCrashReporter, reportViaBackground } from "../src/crash";
import { extensionAlive } from "../src/alive";
import { retireOverlay } from "../src/overlay/types";

/**
 * The overlay, injected by the background only after the user first holds Alt
 * on a page, so ordinary browsing never pays for it.
 */
export default defineUnlistedScript(() => {
  if (globalThis.__circle?.alive?.()) return;
  retireOverlay(); // a copy left over from before an update
  installCrashReporter("overlay", reportViaBackground);
  const controller = new Controller(document);
  const session = new ActionSession(controller, controller.ui, {
    doc: document,
    hostname: controller.hostname,
    testMode: controller.testMode,
  });
  new VoiceSession(controller, controller.ui, session, { doc: document, testMode: controller.testMode });
  controller.alive = extensionAlive;
  globalThis.__circle = controller;
});
