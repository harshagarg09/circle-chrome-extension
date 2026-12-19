/**
 * Circle brand tokens: Glossy Blue.
 * One source of truth for the extension, the website and generated icons.
 */
export const palette = {
  /** Main color: the orb's body. */
  main: "#4C8DFF",
  /** Edges of the orb, pressed states. */
  deep: "#1F55C9",
  /** Glossy highlight on the orb. */
  shine: "#CFE0FF",
  /** Cheeks. */
  blush: "#FFC2D0",
  /** Eyes and text. */
  ink: "#0E1A3A",
  /** Tiles and light surfaces. */
  mist: "#EEF4FF",
  /** Dark surfaces (dark tile, hint bar). */
  night: "#0F1628",
  /** Hairlines and card borders. */
  line: "#DCE6F7",
} as const;

export type PaletteKey = keyof typeof palette;

/** The 12 modes the character can be in (see the character sheet). */
export const characterModes = [
  "rest",
  "glance",
  "curious",
  "selecting",
  "listening",
  "thinking",
  "done",
  "unsure",
  "oops",
  "quiet",
  "notLooking",
  "off",
] as const;

export type CharacterMode = (typeof characterModes)[number];

/** Circle's voice: short, calm, no emoji, no exclamation marks. */
export function isOnVoice(text: string): boolean {
  if (text.includes("!")) return false;
  // Rough emoji check: pictographic code points.
  if (/\p{Extended_Pictographic}/u.test(text)) return false;
  return true;
}
