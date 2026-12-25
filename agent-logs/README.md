# Agent logs

Each file is one full run of Circle's agent: the question, the model's words at every step, each tool call with its input, each tool result (or error), and the final answer. Every step sent the whole conversation so far to the model.

Model: claude-haiku-5-5. Re-run with `ANTHROPIC_API_KEY=… pnpm agent:demo`.

| Example | Question | Tools the agent used | Steps |
|---|---|---|---|
| [A calculation a model gets wrong on its own](01-fibonacci.md) | Calculate the sum of the exponential values of the first 6 Fibonacci numbers. | `calculate` | 2 |
| [Shopping: today's exchange rate plus tax](02-price-in-dollars.md) | What is this in US dollars today, and what would 3 of them cost in rupees with 18% GST added? | `convert_currency`, `calculate` | 2 |
| [An email: days left and what the points add up to](03-points-expiry.md) | How many days do I have before these expire, and how many points would I have if I earn 500 more each month until then? | `days_between`, `calculate` | 3 |
| [The answer is elsewhere on the page](04-find-on-page.md) | Can I return this if it doesn't fit, and how long do I have? | `find_on_page`, `find_on_page` | 2 |
| [A fact that changes: search the web, with no personal details](05-search-web.md) | Can I use these BluChips to book a flight to Goa, and is there anything new about BluChip redemption this month? | `search_web`, `find_on_page` | 2 |

## The tools

- `calculate`: Works out a math expression exactly. Use it for every calculation, however small: never do arithmetic in your head. Supports + - * / % ^, parentheses, pi, e, and the functions exp, ln, log10, sqrt, abs, round(x, digits), floor, ceil, min, max, sum, fib(n) (the nth Fibonacci number, fib(1) = fib(2) = 1).
- `days_between`: Counts the days between two dates, and gives the weekday of each. Use it for deadlines, expiry dates, ages and 'how long until'. Leave 'to' out to count from today.
- `convert_currency`: Converts money between currencies at the official reference rate (European Central Bank and other central banks, through frankfurter.dev). Gives the rate and its date. Optionally for a past date.
- `find_on_page`: Searches the text of the page the user is on (not only what they selected) and returns the matching lines. Use it when the answer may be elsewhere on the page.
- `search_web`: Searches the web and returns a short answer with its sources. Use it for facts that change or aren't on the page: prices, schedules, rules, news. The query must never contain personal details (names of people, emails, phone numbers, account, membership or booking numbers).
