/**
 * Copy plain text and, optionally, HTML in one go. Uses a "copy" event so it works on
 * every page (including plain http pages where the async Clipboard API is missing),
 * as long as it runs inside a user gesture such as a key press.
 */
export function copyRich(text: string, html?: string, doc: Document = document): boolean {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", text);
    if (html) e.clipboardData?.setData("text/html", html);
    e.preventDefault();
    e.stopImmediatePropagation();
    done = true;
  };
  doc.addEventListener("copy", onCopy, true);
  try {
    doc.execCommand("copy");
  } finally {
    doc.removeEventListener("copy", onCopy, true);
  }
  if (!done && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text);
    done = true;
  }
  return done;
}
