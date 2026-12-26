// The lines of the top bar: a list, which an old row may hold as JSON text.
export function topBarLines(value: unknown): string[] {
  let lines = value;
  if (typeof lines === 'string') {
    try {
      lines = JSON.parse(lines);
    } catch {
      return [lines as string];
    }
  }
  return Array.isArray(lines)
    ? lines.filter((l): l is string => typeof l === 'string')
    : [];
}
