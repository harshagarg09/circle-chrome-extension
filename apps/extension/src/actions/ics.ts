import type { CalendarEvent } from "@circle/shared/ai";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** 2026-12-10T15:00 -> 20261210T150000 (floating local time); 2026-12-10 -> 20261210 */
function icsDate(v: string): { value: string; dateOnly: boolean } {
  const [d, t] = v.split("T");
  const date = d!.replace(/-/g, "");
  return t ? { value: `${date}T${t.replace(":", "")}00`, dateOnly: false } : { value: date, dateOnly: true };
}

function addHour(v: string): string {
  const [d, t] = v.split("T");
  if (!t) return v;
  const [h, m] = t.split(":").map(Number);
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCHours(h! + 1, m!);
  return dt.toISOString().slice(0, 16);
}

/** A standard .ics file any calendar app opens. Times are local to the user's calendar. */
export function toIcs(ev: CalendarEvent, now = new Date()): string {
  const start = icsDate(ev.start);
  const end = icsDate(ev.end ?? (ev.allDay ? ev.start : addHour(ev.start)));
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const uid = `${stamp}-${Math.random().toString(36).slice(2, 10)}@circleme.ai`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Circle//circleme.ai//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    start.dateOnly ? `DTSTART;VALUE=DATE:${start.value}` : `DTSTART:${start.value}`,
    end.dateOnly ? `DTEND;VALUE=DATE:${end.value}` : `DTEND:${end.value}`,
    `SUMMARY:${esc(ev.title)}`,
    ev.location ? `LOCATION:${esc(ev.location)}` : "",
    ev.notes ? `DESCRIPTION:${esc(ev.notes)}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);
  return lines.join("\r\n") + "\r\n";
}

/** The day after a YYYY-MM-DD date (calendars end all-day events on the next day). */
function nextDay(d: string): string {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

/** The event's start and end as local wall-clock times (or dates, for all-day events). */
function span(ev: CalendarEvent): { start: string; end: string; allDay: boolean } {
  const allDay = ev.allDay || ev.start.length === 10;
  if (allDay) {
    const start = ev.start.slice(0, 10);
    const lastDay = (ev.end ?? ev.start).slice(0, 10);
    return { start, end: nextDay(lastDay > start ? lastDay : start), allDay };
  }
  return { start: ev.start.slice(0, 16), end: (ev.end ?? addHour(ev.start)).slice(0, 16), allDay };
}

/**
 * Google Calendar's own "new event" page, filled in: one click, then Save. Needs no sign-in to
 * Circle and no calendar access. The details go only to Google, in the user's own browser.
 */
export function googleCalendarUrl(ev: CalendarEvent, timeZone?: string): string {
  const { start, end, allDay } = span(ev);
  const fmt = (v: string) => (allDay ? v.replace(/-/g, "") : `${v.replace(/[-:]/g, "")}00`);
  const q = new URLSearchParams({ action: "TEMPLATE", text: ev.title, dates: `${fmt(start)}/${fmt(end)}` });
  if (ev.location) q.set("location", ev.location);
  if (ev.notes) q.set("details", ev.notes);
  if (timeZone && !allDay) q.set("ctz", timeZone);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** "+05:30" for a local wall-clock time, using this device's time zone rules on that date. */
function offsetAt(local: string): string {
  const mins = -new Date(local).getTimezoneOffset();
  const sign = mins >= 0 ? "+" : "-";
  const a = Math.abs(mins);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** Outlook's "new event" page, filled in: work or school accounts on office.com, personal ones on live.com. */
export function outlookCalendarUrl(ev: CalendarEvent, hostname = ""): string {
  const { start, end, allDay } = span(ev);
  const base = /outlook\.live\.com$/.test(hostname) ? "https://outlook.live.com" : "https://outlook.office.com";
  const stamp = (v: string) => (allDay ? v : `${v}:00${offsetAt(v)}`);
  const q = new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: ev.title, startdt: stamp(start), enddt: stamp(end) });
  if (allDay) q.set("allday", "true");
  if (ev.location) q.set("location", ev.location);
  if (ev.notes) q.set("body", ev.notes);
  return `${base}/calendar/0/deeplink/compose?${q.toString()}`;
}

/** "Thursday, Dec 10 · 3:00 to 4:00 pm" */
export function describeWhen(ev: CalendarEvent, locale?: string): string {
  const start = new Date(ev.start.length === 10 ? `${ev.start}T00:00` : ev.start);
  const day = start.toLocaleDateString(locale, { weekday: "long", month: "short", day: "numeric" });
  if (ev.allDay || ev.start.length === 10) return `${day} · all day`;
  const time = (d: Date) => d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (!ev.end) return `${day} · ${time(start)}`;
  return `${day} · ${time(start)} to ${time(new Date(ev.end))}`;
}

export function downloadFile(name: string, content: string, type: string, doc: Document = document) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
