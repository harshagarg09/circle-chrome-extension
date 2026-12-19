import { palette, type CharacterMode } from "@circle/shared/brand";

/**
 * Circle's character as an SVG string, framework-free, so the same drawing
 * serves React pages, the in-page overlay and icon generation.
 *
 * viewBox is 0 0 168 168; the orb is centred at (84, 88).
 */
export interface OrbOptions {
  size: number;
  mode?: CharacterMode;
  /** Unique suffix for gradient ids when several orbs share a document. */
  id?: string;
}

/** Below this size the face switches to big eyes with no blush or shine. */
export const SMALL_ORB_PX = 28;

export function orbSvg({ size, mode = "rest", id = "o" }: OrbOptions): string {
  const small = size < SMALL_ORB_PX;
  const gid = `circle-orb-${id}`;
  const grey = mode === "notLooking";
  const off = mode === "off";

  if (off) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 168 168" aria-hidden="true"><circle cx="84" cy="88" r="55" fill="none" stroke="#B8B2A7" stroke-width="6" stroke-dasharray="2 12" stroke-linecap="round"/></svg>`;
  }

  const stops = grey
    ? `<stop offset="0" stop-color="#E4E6EA"/><stop offset=".55" stop-color="#A9AEB8"/><stop offset="1" stop-color="#7C828E"/>`
    : `<stop offset="0" stop-color="${palette.shine}"/><stop offset=".55" stop-color="${palette.main}"/><stop offset="1" stop-color="${palette.deep}"/>`;

  const r = small ? 78 : 58;
  const body = `<circle cx="84" cy="88" r="${r}" fill="url(#${gid})"/>`;
  const shine = small
    ? ""
    : `<path d="M48 70a40 40 0 0 1 24-28" fill="none" stroke="#FFFFFF" stroke-opacity=".6" stroke-width="6" stroke-linecap="round"/>`;
  const blush =
    small || grey
      ? ""
      : `<ellipse cx="58" cy="102" rx="8" ry="4.5" fill="${palette.blush}" opacity=".6"/><ellipse cx="112" cy="102" rx="8" ry="4.5" fill="${palette.blush}" opacity=".6"/>`;

  const face = small ? smallEyes() : eyesFor(mode);
  const dim = mode === "quiet" ? ` opacity=".45"` : "";

  // Shine, eyes and face sit in their own groups so a page can move them (the welcome
  // page's orb looks at the pointer: see FollowingOrb).
  return `<svg width="${size}" height="${size}" viewBox="0 0 168 168" aria-hidden="true" style="display:block;overflow:visible"${dim}><defs><radialGradient id="${gid}" cx="38%" cy="34%" r="75%">${stops}</radialGradient></defs>${body}<g class="orb-shine">${shine}</g><g class="orb-face"><g class="orb-eyes">${face}</g>${blush}</g></svg>`;
}

function smallEyes(): string {
  return `<ellipse cx="64" cy="86" rx="13" ry="18" fill="${palette.ink}"/><ellipse cx="104" cy="86" rx="13" ry="18" fill="${palette.ink}"/>`;
}

function dotEyes(dx = 0, dy = 0, rx = 6.5, ry = 8.5): string {
  const e = (cx: number) =>
    `<ellipse cx="${cx + dx}" cy="${84 + dy}" rx="${rx}" ry="${ry}" fill="${palette.ink}"/>` +
    `<circle cx="${cx + dx + 2.5}" cy="${80 + dy}" r="2.2" fill="#FFFFFF"/>`;
  return e(72) + e(98);
}

function eyesFor(mode: CharacterMode): string {
  const ink = palette.ink;
  switch (mode) {
    case "done":
      return `<path d="M64 88q8-11 16 0M90 88q8-11 16 0" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    case "curious":
      return dotEyes(8, -2, 7, 9.5);
    case "selecting":
      return dotEyes(6, 4);
    case "listening":
      return dotEyes(0, 0, 7, 10);
    case "thinking":
      return dotEyes(-4, -6);
    case "oops":
      return dotEyes(0, 6, 5.5, 5.5);
    case "quiet":
      return `<path d="M64 88h15M90 88h15" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    case "notLooking":
      return `<path d="M64 86q8 8 16 0M90 86q8 8 16 0" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;
    default:
      return dotEyes();
  }
}
