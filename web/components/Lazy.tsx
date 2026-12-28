"use client";

import { useEffect, useRef, useState } from "react";

/** Rows waiting for their turn once the first screen is done, one at a time: the page answers your taps in between. */
const queue: (() => void)[] = [];
let busy = false;
function next() {
  const job = queue.shift();
  busy = !!job;
  if (!job) return;
  job();
  const later = () => setTimeout(next, 60);
  if ("requestIdleCallback" in window) requestIdleCallback(later, { timeout: 1500 });
  else later();
}
const FIRST = 1200;

/** Something below the fold: worked out when you scroll near it, or when the page has nothing better to do. */
export default function Lazy({ children, height = 260 }: { children: React.ReactNode; height?: number }) {
  const [on, setOn] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on || !box.current) return;
    const show = () => setOn(true);
    const near = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && show(), { rootMargin: "600px 0px" });
    near.observe(box.current);
    const t = setTimeout(() => {
      queue.push(show);
      if (!busy) next();
    }, FIRST);
    return () => {
      near.disconnect();
      clearTimeout(t);
      const i = queue.indexOf(show);
      if (i >= 0) queue.splice(i, 1);
    };
  }, [on]);
  return on ? children : <div ref={box} style={{ minHeight: height }} aria-hidden />;
}
