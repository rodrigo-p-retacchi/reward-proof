/** "auto" when the visitor asked the system for less motion, "smooth" otherwise. */
export function scrollBehavior(): ScrollBehavior {
  const reduce = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduce ? "auto" : "smooth";
}
