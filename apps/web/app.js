// Waitlist form: posts to the Circle API. Messages follow Circle's voice: short and calm.
const api = document.querySelector('meta[name="circle-api"]')?.content ?? "https://api.circleme.ai";
const form = document.getElementById("waitlist-form");
const status = document.getElementById("waitlist-status");

function say(text, isError = false) {
  status.textContent = text;
  status.classList.toggle("error", isError);
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const email = String(data.get("email") ?? "").trim();
  const role = String(data.get("role") ?? "").trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    say("Please enter a valid email address.", true);
    return;
  }
  const button = form.querySelector("button");
  button.disabled = true;
  say("Adding you.");
  try {
    const res = await fetch(`${api}/waitlist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role: role || undefined, source: "website" }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      say(body?.error?.message ?? "That didn't work. Please try again.", true);
    } else if (body.created) {
      say("You're on the list. We'll email you when your invite is ready.");
      form.reset();
    } else {
      say("You're already on the list.");
    }
  } catch {
    say("Can't reach Circle right now. Please try again in a minute.", true);
  } finally {
    button.disabled = false;
  }
});
