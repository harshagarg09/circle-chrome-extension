// A stand-in API for store screenshots only: answers are written examples of the kind of
// answer Circle gives, so screenshots read naturally without an API key. Replace the screenshots
// with ones taken against the real API (see store/README.md) before the public launch.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8790);

const ANSWERS = {
  explain:
    "This chart shows how many words students remembered a day after learning them, by how long they slept that night.\n\n- **8 hours of sleep:** 42 words\n- **6 hours:** 31 words\n- **4 hours:** 22 words\n\nIn short: the more they slept, the more they remembered. Eight hours almost doubled recall compared with four.",
  summarize:
    "- Students who slept at least eight hours after studying remembered far more the next day.\n- Sleep, not extra review, made the biggest difference.\n- An all-nighter before an exam is likely to backfire.",
  ask: "The study included 180 undergraduates. They learned a list of new words in the evening and were tested the next afternoon.",
  "draft-reply":
    "Hi Anita,\n\nThanks for the reminder. I'll send the chapter 2 draft by Thursday evening so you have it before Friday.\n\nSee you at office hours on Thursday.\n\nThanks,\nMaya",
};

createServer(async (req, res) => {
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
  if (req.url === "/health") return res.writeHead(200, { "Content-Type": "application/json", ...cors }).end('{"ok":true}');
  if (req.url === "/ai/run" && req.method === "POST") {
    let body = "";
    for await (const c of req) body += c;
    const { action } = JSON.parse(body);
    res.writeHead(200, { "Content-Type": "text/event-stream", ...cors });
    const text = ANSWERS[action] ?? ANSWERS.explain;
    for (const w of text.match(/\S+\s*/g)) {
      res.write(`event: delta\ndata: ${JSON.stringify({ text: w })}\n\n`);
      await new Promise((r) => setTimeout(r, 4));
    }
    res.write(`event: done\ndata: ${JSON.stringify({ model: "example", usage: { inputTokens: 0, outputTokens: 0 }, ms: 0 })}\n\n`);
    return res.end();
  }
  res.writeHead(404, cors).end();
}).listen(port, () => console.log(`example API on ${port}`));
