# Store images

| File | Size | Use |
| --- | --- | --- |
| `1-hold-alt.png` … `5-what-i-know.png` | 1280 x 800 | Screenshots, in this order |
| `promo-small-440x280.png` | 440 x 280 | Small promo tile (required) |
| `promo-marquee-1400x560.png` | 1400 x 560 | Marquee (optional; needed to be featured) |

They're taken from the real extension on the test pages, by `tests/store/screenshots.spec.ts`.

**The answers in screenshots 2 to 5 are written examples**, served by `tests/store/example-api.mjs`, so the images read naturally without an API key. Before the public listing, retake them with real answers:

```bash
# Terminal 1: the real API, with ANTHROPIC_API_KEY in apps/api/.dev.vars
pnpm dev:api
# Terminal 2
WXT_API_URL=http://localhost:8787 pnpm build:ext
pnpm --filter @circle/e2e store
```

Check each answer is accurate before uploading. The store asks that screenshots show the real experience.

To change the examples, edit `example-api.mjs`, build with `WXT_API_URL=http://localhost:8790`, then run `pnpm --filter @circle/e2e store`.
