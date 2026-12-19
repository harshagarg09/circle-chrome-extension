// Serves tests/pages/ for the end-to-end suite. Usage: node --experimental-strip-types serve-pages.ts 4310
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] ?? 4310);
const root = join(fileURLToPath(new URL(".", import.meta.url)), "pages");
const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(root, path === "/" ? "index.html" : path);
  try {
    const body = await readFile(file);
    const headers: Record<string, string> = { "Content-Type": types[extname(file)] ?? "application/octet-stream" };
    // ?tt=1 turns on Trusted Types the way Gmail does, so DOM writes from raw strings throw.
    if (new URL(req.url ?? "/", "http://x").searchParams.get("tt")) headers["Content-Security-Policy"] = "require-trusted-types-for 'script'";
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, () => console.log(`Test pages on http://localhost:${port}`));
