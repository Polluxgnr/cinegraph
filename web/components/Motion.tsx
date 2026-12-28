"use client";

import { MotionConfig } from "motion/react";

/** Someone who asks their device for less movement gets fades, without slides and springs. */
export default function Motion({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
