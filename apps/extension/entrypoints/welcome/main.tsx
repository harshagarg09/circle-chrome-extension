import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/styles/fonts";
import { installCrashReporter, reportViaBackground } from "../../src/crash";
import "../../src/styles/tokens.css";
import "./welcome.css";
import { FollowingOrb } from "../../src/character/FollowingOrb";
import { startCircleHere } from "../../src/overlay/inpage";
import { getSettings, setSettings } from "../../src/settings";

const steps = [
  ["Hold Alt", "I wake up beside your cursor and show what I can see."],
  ["Point, box or circle", "Click a paragraph, drag a box, or draw a loop around anything."],
  ["Pick an action", "Explain, summarize, reply, save. Results open right where you are."],
] as const;

/** Exactly what the user agrees to. The same list is on What I know and in the privacy policy. */
const promises = [
  "I read a page only when you circle something on it, and only to do what you picked.",
  "I send what you circled, and some of the page around it, to the AI so answers are accurate. I don't keep it after the answer, and it's never used to train AI.",
  "Your Library stays on this device, and syncs to your account only if you sign in.",
  "I never send an email or create an event without you pressing the button.",
  "I close my eyes on banking, payment, password and sign-in pages, and anywhere you add.",
  "You can see and delete everything in What I know.",
];

const track = (step: string, consentGiven: boolean) =>
  void chrome.runtime.sendMessage({ type: "circle/track", name: "onboarding_step", props: { step, consentGiven } }).catch(() => undefined);

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch${on ? " on" : ""}`} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

function Welcome() {
  const [consent, setConsent] = useState<boolean | null>(null);
  const [telemetry, setTelemetry] = useState(true);
  const started = useRef(false);

  useEffect(() => {
    void getSettings().then((s) => {
      setConsent(s.consent);
      setTelemetry(s.telemetry);
    });
  }, []);

  // After consent, Circle wakes up on this page too, for "Try it now".
  useEffect(() => {
    if (consent && !started.current) {
      started.current = true;
      startCircleHere(document);
    }
  }, [consent]);

  const agree = async () => {
    await setSettings({ consent: true, consentAt: Date.now(), telemetry });
    setConsent(true);
    track("consent", true);
  };

  return (
    <main className="welcome">
      <section className="intro">
        <FollowingOrb size={140} mode={consent ? "done" : "rest"} className="bounce" />
        <h1>Hi, I'm Circle.</h1>
        <p className="lead">Circle anything on the web, and I'll take it from there.</p>
        <ol className="steps">
          {steps.map(([title, body], i) => (
            <li key={title}>
              <span className="num">{i + 1}</span>
              <div>
                <strong>{title}</strong>
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="beta-note">Circle is free while it's in beta. When Pro launches, beta users get a founding price.</p>
      </section>

      {consent === false && (
        <aside className="card" aria-labelledby="before">
          <h2 id="before">Before we start</h2>
          <ul className="promises">
            {promises.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <div className="opt">
            <div>
              <strong>Help improve Circle</strong>
              <p>Anonymous usage stats: which actions you pick and how fast they are. Never page content, titles or addresses.</p>
            </div>
            <Toggle on={telemetry} onChange={setTelemetry} label="Help improve Circle" />
          </div>
          <div className="opt">
            <div>
              <strong>Suggestions on their own</strong>
              <p>I stay quiet unless you ask. This arrives in a later version.</p>
            </div>
            <Toggle on={false} onChange={() => undefined} label="Suggestions on their own" disabled />
          </div>
          <div className="buttons">
            <button type="button" className="btn btn-primary grow" onClick={() => void agree()}>
              Sounds good
            </button>
            <button type="button" className="btn" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL("/settings.html") })}>
              Customize
            </button>
          </div>
          <p className="fine">
            Nothing is read until you press Sounds good. <a href="https://circleme.ai/privacy" target="_blank" rel="noreferrer">Privacy policy</a>
          </p>
        </aside>
      )}

      {consent && (
        <aside className="try">
          <p className="kicker">Try it now</p>
          <p className="try-text" id="try">
            Hold Alt and draw a circle around this sentence. I'll explain it in one line.
          </p>
          <p className="fine">You're all set. Settings and everything I know live in What I know.</p>
          <button type="button" className="btn" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL("/settings.html") })}>
            Open What I know
          </button>
        </aside>
      )}
    </main>
  );
}

installCrashReporter("welcome", reportViaBackground);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Welcome />
  </StrictMode>,
);
