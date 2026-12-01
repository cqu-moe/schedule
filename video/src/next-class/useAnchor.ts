import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useDelayRender } from "remotion";

export type Box = { x: number; y: number; w: number; h: number };

// Read the genuine UI target in composition coordinates, including Studio's Fit scale.
export function useAnchor(
  selector: string,
  within?: RefObject<HTMLDivElement | null>,
  enabled = true,
) {
  const ref = useRef<HTMLDivElement>(null);
  const root = within ?? ref;
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const { delayRender, continueRender } = useDelayRender();
  useLayoutEffect(() => {
    if (!enabled) return;
    const handle = delayRender("Locate " + selector);
    let active = true;
    let request = 0;
    const measure = () => {
      if (!active) return;
      // A direct seek can mount a child before the parent canvas ref is set.
      const container = root.current;
      const target = container
        ?.querySelector(selector)
        ?.getBoundingClientRect();
      const parent = container?.getBoundingClientRect();
      if (!container || !target?.width || !parent?.width) {
        request = requestAnimationFrame(measure);
        return;
      }
      const ratio = container.offsetWidth / parent.width;
      setBox({
        x: (target.left - parent.left) * ratio,
        y: (target.top - parent.top) * ratio,
        w: target.width * ratio,
        h: target.height * ratio,
      });
      continueRender(handle);
    };
    document.fonts.ready.then(() => {
      if (active)
        request = requestAnimationFrame(() => {
          request = requestAnimationFrame(measure);
        });
    });
    return () => {
      active = false;
      cancelAnimationFrame(request);
      continueRender(handle);
    };
  }, [selector, root, enabled, delayRender, continueRender]);
  return { ref, box };
}
