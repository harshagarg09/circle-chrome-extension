import { useId } from "react";
import type { CharacterMode } from "@circle/shared";
import { orbSvg } from "./orb-svg";

export function Orb({ size, mode = "rest", className }: { size: number; mode?: CharacterMode; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <span
      className={className}
      style={{ display: "inline-block", width: size, height: size, lineHeight: 0 }}
      // The SVG is generated from constants only; no user input reaches it.
      dangerouslySetInnerHTML={{ __html: orbSvg({ size, mode, id }) }}
    />
  );
}
