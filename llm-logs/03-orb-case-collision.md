# 03 · The Orb case-collision fix

The first `WXT_API_URL=http://localhost:8787 pnpm build:ext` on this Mac failed before a single test ran:

```
ERROR entrypoints/settings/App.tsx (5:9): "Orb" is not exported by "src/character/orb.ts",
imported by "entrypoints/settings/App.tsx".
```

**Agent (tools: `shell` + `grep`):** listed `apps/extension/src/character/` and found two files that differ only by case:

```
Orb.tsx    the React component (exports Orb)
orb.ts     the SVG helper (exports orbSvg, SMALL_ORB_PX, OrbOptions)
```

On macOS's case-insensitive filesystem, the extensionless import `character/Orb` resolves extensions in order — `Orb.ts` matches `orb.ts` case-insensitively and wins before `Orb.tsx` is ever tried. On Linux (where CI runs) `Orb.ts` simply doesn't exist, so the build passed there and the bug never surfaced.

**Agent (tool: shell):** renamed the helper to remove the collision entirely:

```bash
mv apps/extension/src/character/orb.ts apps/extension/src/character/orb-svg.ts
```

**Agent (tool: edit):** updated its three importers:

| File | Change |
|---|---|
| `src/character/Orb.tsx` | `from "./orb"` → `from "./orb-svg"` |
| `src/overlay/ui.ts` | `from "../character/orb"` → `from "../character/orb-svg"` |
| `test/config.test.ts` | `from "../src/character/orb"` → `from "../src/character/orb-svg"` |

**Agent (tool: shell):** `pnpm --filter @circle/extension typecheck` → clean, and the rebuild succeeded (1.05 MB). Later, the full unit suite confirmed it: `apps/extension` 78/78, including the rewritten `config.test.ts`.
