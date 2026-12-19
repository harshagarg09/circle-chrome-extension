import { useEffect, useRef } from "react";
import type { CharacterMode } from "@circle/shared";
import { Orb } from "./Orb";

/** Only open eyes blink; the happy closed eyes of "done" stay as they are. */
const blinks = (mode?: CharacterMode) => !mode || mode === "rest" || mode === "curious" || mode === "listening";

/** How far the face can travel from the centre, in the orb's drawing units (the orb's radius is 58). */
const REACH = 11;
/** Within this many pixels of the orb, the look eases toward the centre instead of the rim. */
const NEAR_PX = 180;

/**
 * The orb, looking at the pointer: its face slides toward wherever the pointer is, as if
 * the sphere were turning to watch, and the shine slides the other way to sell the turn.
 * It eases back to centre when the pointer leaves the page, and blinks now and then.
 * Holds still for people who ask for reduced motion.
 */
export function FollowingOrb({ size, mode, className }: { size: number; mode?: CharacterMode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let target = { x: 0, y: 0 };
    const now = { x: 0, y: 0 };
    let raf = 0;

    const step = () => {
      now.x += (target.x - now.x) * 0.16;
      now.y += (target.y - now.y) * 0.16;
      el.style.setProperty("--look-x", now.x.toFixed(2));
      el.style.setProperty("--look-y", now.y.toFixed(2));
      raf = Math.abs(target.x - now.x) + Math.abs(target.y - now.y) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    const lookAt = (x: number, y: number) => {
      target = { x, y };
      if (!raf) raf = requestAnimationFrame(step);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      // The orb's centre is at (84, 88) of its 168-unit drawing.
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + (r.height * 88) / 168);
      const d = Math.hypot(dx, dy);
      if (d < 1) return lookAt(0, 0);
      const pull = Math.min(1, d / NEAR_PX);
      lookAt((dx / d) * REACH * pull, (dy / d) * REACH * 0.8 * pull);
    };
    const onLeave = () => lookAt(0, 0);

    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, []);

  return (
    <span ref={ref} className={`following-orb${blinks(mode) ? " blinks" : ""}${className ? ` ${className}` : ""}`} data-testid="following-orb" style={{ display: "inline-block", lineHeight: 0 }}>
      <Orb size={size} mode={mode} />
    </span>
  );
}
