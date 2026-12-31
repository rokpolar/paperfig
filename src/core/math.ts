import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';

export interface RenderedMathSvg {
  width: number;
  height: number;
  /** Uniform viewBox-unit -> px factor. */
  scale: number;
  /** Distance in px from the math baseline to the top / bottom of its ink box. */
  ascent: number;
  descent: number;
  viewBox: { minX: number; minY: number; width: number; height: number };
  innerMarkup: string;
}

export interface TextSegment {
  type: 'text' | 'math';
  content: string;
}

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

// The `html` package (\href, \style, \class, \cssId) can emit <a href="javascript:..."> and inline CSS,
// neither of which belongs in a self-contained publication SVG.
const texInput = new TeX({
  packages: AllPackages.filter((name) => name !== 'html'),
});

// fontCache: 'none' emits 100% self-contained pure <path> elements — safe in GitHub README, Illustrator, Inkscape, and PDF!
const svgOutput = new SVG({
  fontCache: 'none',
});

const mathDocument = mathjax.document('', {
  InputJax: texInput,
  OutputJax: svgOutput,
});

const MATH_SEGMENT = /(?<!\\)\$((?:\\[\s\S]|[^$\\])+)\$/;

const mathCache = new Map<string, RenderedMathSvg>();

/**
 * Render a LaTeX expression to pure SVG paths (no foreignObject, no external fonts).
 */
export function renderLatexToPureSvg(tex: string, fontSizePx: number): RenderedMathSvg {
  const cacheKey = `${fontSizePx}:${tex}`;
  const cached = mathCache.get(cacheKey);
  if (cached) return cached;

  try {
    const node = mathDocument.convert(tex, { display: false });
    const rawHtml = adaptor.innerHTML(node);

    // MathJax reports malformed TeX as an <merror> box instead of throwing
    if (rawHtml.includes('data-mml-node="merror"')) {
      throw new Error('Malformed TeX');
    }

    // Greedy up to the LAST </svg>: stretchy delimiters (\underbrace, tall \left( ... \right))
    // contain nested <svg> elements, so a lazy match would truncate the markup.
    const svgMatch = rawHtml.match(/<svg([^>]*)>([\s\S]*)<\/svg>/);
    if (!svgMatch) {
      throw new Error('MathJax did not return an <svg> element');
    }

    let innerMarkup = svgMatch[2];
    const vbParts = (svgMatch[1].match(/viewBox="([^"]+)"/)?.[1] ?? '0 0 1000 1000')
      .trim()
      .split(/\s+/)
      .map(Number);

    const viewBox = {
      minX: vbParts[0] || 0,
      minY: vbParts[1] || 0,
      width: vbParts[2] || 1000,
      height: vbParts[3] || 1000,
    };

    // In MathJax SVG output, 1000 viewBox units = 1em (= fontSizePx), with the baseline at y = 0.
    const scale = fontSizePx / 1000;

    // Strip data-mml-node / data-* attributes for ultra-clean publication SVG output
    innerMarkup = innerMarkup
      .replace(/\sdata-[a-z0-9-]+="[^"]*"/gi, '')
      .replace(/\saria-[a-z0-9-]+="[^"]*"/gi, '')
      .replace(/\srole="[^"]*"/gi, '')
      .replace(/\sfocusable="[^"]*"/gi, '');

    const result: RenderedMathSvg = {
      width: viewBox.width * scale,
      height: viewBox.height * scale,
      scale,
      ascent: -viewBox.minY * scale,
      descent: (viewBox.minY + viewBox.height) * scale,
      viewBox,
      innerMarkup,
    };

    if (mathCache.size > 500) {
      mathCache.clear();
    }
    mathCache.set(cacheKey, result);
    return result;
  } catch {
    // Graceful fallback if malformed TeX is entered while typing: show the raw source
    const width = Math.max(12, estimatePlainTextWidth(tex, fontSizePx));
    const ascent = fontSizePx * 0.9;
    const descent = fontSizePx * 0.25;
    return {
      width,
      height: ascent + descent,
      scale: 1,
      ascent,
      descent,
      viewBox: { minX: 0, minY: -ascent, width, height: ascent + descent },
      innerMarkup: `<text x="0" y="0" font-size="${fmt(fontSizePx)}" stroke="none">${escapeXml(tex)}</text>`,
    };
  }
}

/** Splits a line into plain text and `$...$` math. Write `\$` for a literal dollar sign. */
export function parseRichSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const pushText = (raw: string) => {
    if (raw) segments.push({ type: 'text', content: raw.replace(/\\\$/g, '$') });
  };
  const regex = new RegExp(MATH_SEGMENT, 'g');
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    pushText(text.slice(lastIdx, match.index));
    segments.push({ type: 'math', content: match[1] });
    lastIdx = regex.lastIndex;
  }
  pushText(text.slice(lastIdx));

  return segments.length > 0 ? segments : [{ type: 'text', content: '' }];
}

export function hasMathSyntax(text: string): boolean {
  return MATH_SEGMENT.test(text);
}

/** Inter Regular advance widths (1/100 em) for ASCII 32..126. */
const ASCII_WIDTHS = [
  28, 29, 47, 63, 64, 98, 64, 30, 36, 36, 50, 66, 29, 46, 29, 36, 63, 41, 61, 62, 65, 59, 62, 57,
  62, 62, 29, 30, 66, 66, 66, 51, 97, 69, 65, 73, 72, 60, 59, 75, 74, 27, 57, 67, 57, 90, 75, 76,
  64, 76, 64, 64, 65, 74, 69, 99, 68, 68, 63, 36, 36, 36, 47, 46, 32, 56, 61, 57, 61, 58, 37, 61,
  59, 24, 24, 55, 24, 88, 59, 60, 61, 61, 38, 53, 33, 59, 56, 82, 55, 56, 55, 43, 33, 43, 66,
];
const WIDE_GLYPH =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\u2600-\u27BF]|\p{Extended_Pictographic}/u;

export type FontKind = 'sans' | 'serif' | 'mono';

/** Classifies a CSS font stack by its generic fallback so widths match what will be drawn. */
export function fontKindOf(fontFamily: string): FontKind {
  if (/monospace\s*$/.test(fontFamily)) return 'mono';
  return /(^|[\s,])serif\s*$/.test(fontFamily) ? 'serif' : 'sans';
}

export function estimatePlainTextWidth(
  text: string,
  fontSize: number,
  bold = false,
  kind: FontKind = 'sans'
): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x300 && code <= 0x36f) continue; // combining marks
    if (WIDE_GLYPH.test(ch)) width += 1;
    else if (kind === 'mono') width += 0.6;
    else width += (ASCII_WIDTHS[code - 32] ?? (ch === '·' ? 29 : ch === '—' ? 100 : 66)) / 100;
  }
  const kindScale = kind === 'serif' ? (bold ? 0.95 : 0.9) : 1;
  return width * fontSize * kindScale * (bold && kind !== 'mono' ? 1.03 : 1);
}

/**
 * Text is positioned by an explicit alphabetic baseline rather than `dominant-baseline`,
 * which Illustrator and several PDF converters ignore.
 */
export function baselineFor(centerY: number, fontSize: number): number {
  return centerY + fontSize * 0.35;
}

const MATH_FONT_SCALE = 1.04;
const MATH_SIDE_GAP = 1;

export function measureRichLine(
  line: string,
  fontSize: number,
  bold = false,
  kind: FontKind = 'sans'
): { width: number; height: number } {
  const segments = parseRichSegments(line);
  const isPureMath = segments.length === 1 && segments[0].type === 'math';
  const baseline = baselineFor(0, fontSize);
  let width = 0;
  let halfHeight = fontSize * 0.625;

  for (const seg of segments) {
    if (seg.type === 'text') {
      width += estimatePlainTextWidth(seg.content, fontSize, bold, kind);
    } else {
      const math = renderLatexToPureSvg(seg.content, fontSize * MATH_FONT_SCALE);
      width += math.width + MATH_SIDE_GAP * 2;
      halfHeight = Math.max(
        halfHeight,
        isPureMath
          ? math.height / 2 + 1
          : Math.max(math.ascent - baseline, math.descent + baseline) + 1
      );
    }
  }

  return { width, height: halfHeight * 2 };
}

export function renderRichLineSvg(
  line: string,
  anchorX: number,
  centerY: number,
  opts: {
    fontSize: number;
    fontFamily: string;
    fontWeight?: number | string;
    fill: string;
    align?: 'center' | 'left';
  }
): string {
  const segments = parseRichSegments(line);
  const bold = Number(opts.fontWeight ?? 400) >= 600;
  const align = opts.align ?? 'center';
  const kind = fontKindOf(opts.fontFamily);
  const baselineY = baselineFor(centerY, opts.fontSize);

  const textEl = (content: string, x: number, anchor: 'start' | 'middle') =>
    `<text x="${fmt(x)}" y="${fmt(baselineY)}" text-anchor="${anchor}" font-family="${escapeXml(
      opts.fontFamily
    )}" font-size="${opts.fontSize}" font-weight="${opts.fontWeight ?? 500}" fill="${
      opts.fill
    }" xml:space="preserve">${escapeXml(content)}</text>`;

  // Fast path: plain text with no LaTeX math
  if (segments.length === 1 && segments[0].type === 'text') {
    return textEl(segments[0].content, anchorX, align === 'left' ? 'start' : 'middle').replace(
      ' xml:space="preserve"',
      ''
    );
  }

  const isPureMath = segments.length === 1;
  const measured = segments.map((seg) => {
    if (seg.type === 'text') {
      const width = estimatePlainTextWidth(seg.content, opts.fontSize, bold, kind);
      return { seg, width, math: null };
    }
    const math = renderLatexToPureSvg(seg.content, opts.fontSize * MATH_FONT_SCALE);
    return { seg, width: math.width + MATH_SIDE_GAP * 2, math };
  });

  const totalWidth = measured.reduce((sum, item) => sum + item.width, 0);
  let cursorX = align === 'left' ? anchorX : anchorX - totalWidth / 2;
  const parts: string[] = [];

  measured.forEach((item, idx) => {
    if (item.math) {
      const m = item.math;
      const x = cursorX + MATH_SIDE_GAP - m.viewBox.minX * m.scale;
      // Standalone formulas are optically centered; inline ones share the text baseline.
      const y = isPureMath ? centerY + (m.ascent - m.descent) / 2 : baselineY;
      const inner = m.innerMarkup.replace(/currentColor/g, opts.fill);
      // Scale needs full precision: rounding 0.0109 to 0.01 visibly shrinks every formula.
      parts.push(
        `<g fill="${opts.fill}" stroke="${opts.fill}" stroke-width="0" transform="translate(${fmt(x)}, ${fmt(
          y
        )}) scale(${Number(m.scale.toFixed(6))})">${inner}</g>`
      );
    } else if (item.seg.content.trim().length > 0) {
      // Pin the first run to its left edge so left-aligned bullets line up exactly
      parts.push(
        idx === 0 && align === 'left'
          ? textEl(item.seg.content, cursorX, 'start')
          : textEl(item.seg.content, cursorX + item.width / 2, 'middle')
      );
    }
    cursorX += item.width;
  });

  return `<g>${parts.join('')}</g>`;
}

export function escapeXml(str: string): string {
  return str
    // Control characters are illegal in XML 1.0 even when escaped
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Own-property lookup safe against prototype keys such as "constructor" or "toString". */
export function ownLookup<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  return record[key];
}

const CSS_NAMED_COLORS = new Set([
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
  'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
  'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta', 'darkolivegreen',
  'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray',
  'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dimgrey',
  'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite',
  'gold', 'goldenrod', 'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred',
  'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue',
  'lightcoral', 'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink',
  'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue',
  'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue',
  'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumspringgreen',
  'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin',
  'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange', 'orangered', 'orchid',
  'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff', 'peru',
  'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue',
  'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell', 'sienna', 'silver', 'skyblue',
  'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen', 'steelblue', 'tan', 'teal', 'thistle',
  'tomato', 'turquoise', 'violet', 'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen',
]);

/**
 * Normalizes a literal CSS color into an SVG 1.1 / PDF-safe opaque literal.
 * Drops `currentColor`, invalid names (`NaN`/`undefined`), strips alpha from #RGBA/#RRGGBBAA,
 * and converts rgb()/rgba() to #RRGGBB.
 */
export function sanitizeSvgColor(color?: string): string | undefined {
  if (!color) return undefined;
  const s = color.trim();
  if (!s || /^currentcolor$/i.test(s) || /^transparent$/i.test(s)) return undefined;
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  if (/^#[0-9a-f]{8}$/i.test(s)) return s.slice(0, 7);
  if (/^#[0-9a-f]{4}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  const rgbMatch = s.match(
    /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.%]+)?\s*\)$/i
  );
  if (rgbMatch) {
    const hex = [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('');
    return `#${hex}`;
  }
  if (CSS_NAMED_COLORS.has(s.toLowerCase())) return s.toLowerCase();
  return undefined;
}

export function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}
