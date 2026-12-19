import { ActionSession } from "../actions/session";
import { VoiceSession } from "../voice/voice";
import { Controller } from "./controller";

/**
 * Circle on Circle's own pages (the welcome page's "Try it now"), where the page loader
 * doesn't run. Same overlay, same Alt hold, no injection step.
 */
export function startCircleHere(doc: Document = document): Controller {
  const controller = new Controller(doc);
  const session = new ActionSession(controller, controller.ui, { doc, hostname: controller.hostname, testMode: controller.testMode });
  new VoiceSession(controller, controller.ui, session, { doc, testMode: controller.testMode });
  const win = doc.defaultView!;
  let timer: number | undefined;
  let active = false;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    if (active) controller.deactivate();
    active = false;
  };
  win.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Alt") {
        if (e.altKey && !active) stop();
        return;
      }
      if (e.repeat || timer !== undefined || active) return;
      timer = win.setTimeout(() => {
        active = true;
        controller.activate({ source: "alt" });
      }, 150);
    },
    true,
  );
  win.addEventListener(
    "keyup",
    (e) => {
      if (e.key !== "Alt") return;
      if (active) e.preventDefault();
      stop();
    },
    true,
  );
  win.addEventListener("blur", stop);
  return controller;
}
