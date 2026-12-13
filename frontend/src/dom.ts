export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key === "role") node.setAttribute("role", String(value));
    else if (key.startsWith("aria") && key.length > 4) node.setAttribute(`aria-${key.slice(4).toLowerCase()}`, String(value));
    else (node as Record<string, unknown>)[key] = value;
  }
  node.append(...children);
  return node;
}
