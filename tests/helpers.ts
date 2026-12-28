import { expect } from 'vitest';
import { DiagramSpec } from '../src/core/schema';
import { parseDiagramYaml } from '../src/core/parser';

export function parseOk(yaml: string): { spec: DiagramSpec; warnings: string[] } {
  const parsed = parseDiagramYaml(yaml);
  if (!parsed.ok) throw new Error(`Expected valid YAML, got: ${parsed.error}`);
  return parsed;
}

const ATTR = /\s+([\w:.-]+)="([^"<]*)"/y;

/** Strict-enough XML check: balanced tags, quoted unique attributes, no stray `<` or bare `&`. */
export function assertWellFormedXml(xml: string): void {
  const stack: string[] = [];
  const src = xml.replace(/^<\?xml[^?]*\?>\s*/, '');
  let i = 0;
  let roots = 0;
  const checkText = (text: string) => {
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(text)) {
      throw new Error(`Bare ampersand near: ${text.slice(0, 80)}`);
    }
  };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    checkText(src.slice(i, lt < 0 ? undefined : lt));
    if (lt < 0) break;
    const close = /<\/([\w:.-]+)\s*>/y;
    close.lastIndex = lt;
    const closing = close.exec(src);
    if (closing) {
      const open = stack.pop();
      if (open !== closing[1]) throw new Error(`</${closing[1]}> closes <${open}>`);
      i = close.lastIndex;
      continue;
    }
    const openTag = /<([\w:.-]+)/y;
    openTag.lastIndex = lt;
    const opening = openTag.exec(src);
    if (!opening) throw new Error(`Malformed tag near: ${src.slice(lt, lt + 80)}`);
    if (stack.length === 0) roots++;
    i = openTag.lastIndex;
    const seen = new Set<string>();
    for (;;) {
      ATTR.lastIndex = i;
      const attr = ATTR.exec(src);
      if (!attr) break;
      if (seen.has(attr[1])) throw new Error(`Duplicate attribute ${attr[1]} on <${opening[1]}>`);
      seen.add(attr[1]);
      checkText(attr[2]);
      i = ATTR.lastIndex;
    }
    const end = /\s*(\/?)>/y;
    end.lastIndex = i;
    const ending = end.exec(src);
    if (!ending) throw new Error(`Malformed attributes near: ${src.slice(lt, lt + 120)}`);
    if (!ending[1]) stack.push(opening[1]);
    i = end.lastIndex;
  }
  if (stack.length > 0) throw new Error(`Unclosed <${stack.at(-1)}>`);
  if (roots !== 1) throw new Error(`Expected 1 root element, found ${roots}`);
}

/** Asserts the output contract every exported SVG must satisfy. */
export function assertPureSvg(svg: string, width: number, height: number): void {
  assertWellFormedXml(svg);
  expect(svg).not.toMatch(/<(foreignObject|script|style|image|iframe|a)\b/i);
  expect(svg).not.toMatch(/\son\w+=/i);
  expect(svg).not.toMatch(/javascript:|rgba\(|dominant-baseline|currentColor/);
  expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);

  // Every url(#id) reference resolves, ids are unique, and nothing external is referenced
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
  for (const [, ref] of svg.matchAll(/url\(([^)]*)\)/g)) {
    expect(ref.startsWith('#')).toBe(true);
    expect(ids).toContain(ref.slice(1));
  }
}
