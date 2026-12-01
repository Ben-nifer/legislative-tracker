// Join class names, skipping falsy values. Tailwind conflicts are not merged:
// primitives put caller classes last, so prefer adding over overriding.
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}
