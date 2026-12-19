import { extensionAlive } from "../src/alive";

/**
 * On circleme.ai only: makes the "Add to Circle" buttons on skill pages work, and lets
 * those pages know Circle is installed. The page never talks to the extension directly;
 * it marks buttons with data-circle-skill="<id>", and the extension fetches that skill
 * from its own API, so a page can't hand Circle a recipe of its choosing.
 */
export default defineContentScript({
  matches: ["*://circleme.ai/*", "*://www.circleme.ai/*"],
  runAt: "document_idle",
  main() {
    const root = document.documentElement;
    root.dataset.circleExtension = "1";
    const ID = /^sk_[A-Za-z0-9]{16}$/;

    const mark = async () => {
      if (!extensionAlive()) return;
      const r = (await chrome.runtime.sendMessage({ type: "circle/skills/installed" }).catch(() => null)) as { skills?: { id: string }[] } | null;
      const have = new Set((r?.skills ?? []).map((s) => s.id));
      for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-circle-skill]"))) {
        if (b.dataset.circleState !== "added" && have.has(b.dataset.circleSkill ?? "")) {
          b.dataset.circleState = "added";
          b.textContent = "Added to Circle";
        }
      }
    };

    document.addEventListener("click", (e) => {
      if (!extensionAlive()) return; // a copy from before an update; the fresh one handles it
      const b = (e.target as Element | null)?.closest<HTMLButtonElement>("[data-circle-skill]");
      const id = b?.dataset.circleSkill ?? "";
      if (!b || !ID.test(id) || b.dataset.circleState === "added" || b.dataset.circleState === "adding") return;
      e.preventDefault();
      b.dataset.circleState = "adding";
      b.textContent = "Adding…";
      void chrome.runtime
        .sendMessage({ type: "circle/skills/install", id })
        .then((r: { ok?: boolean; error?: string } | undefined) => {
          b.dataset.circleState = r?.ok ? "added" : "failed";
          b.textContent = r?.ok ? "Added to Circle" : (r?.error ?? "Couldn't add it. Try again.");
        })
        .catch(() => {
          b.dataset.circleState = "failed";
          b.textContent = "Couldn't add it. Try again.";
        });
    });

    void mark();
    // Gallery pages render their buttons after loading the list.
    let timer: number | undefined;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void mark(), 150);
    }).observe(document.body, { childList: true, subtree: true });
  },
});
