import { ICON_PATHS } from './icons';
import { estimatePlainTextWidth, FontKind, measureRichLine } from './math';
import { NodeSpec } from './schema';

/**
 * Single source of truth for node typography. The layout engine sizes boxes from these metrics and
 * the renderer places text with the same ones, so tall formulas can never drift out of their card.
 */
export const SUB_FONT_SIZE = 10.5;
export const DETAIL_FONT_SIZE = 10.5;
export const TAG_FONT_SIZE = 9.2;
export const TAG_GAP = 5;

export interface ContentLine {
  text: string;
  width: number;
  height: number;
}

export interface NodeContent {
  labelFontSize: number;
  labelLines: ContentLine[];
  subLines: Array<ContentLine & { mono: boolean }>;
  detailLines: ContentLine[];
  tags: Array<{ text: string; width: number }>;
  hasIcon: boolean;
  /** Label + sublabel block. */
  headerHeight: number;
  width: number;
  height: number;
}

export function hasKnownIcon(icon?: string): icon is string {
  return Boolean(icon && Object.hasOwn(ICON_PATHS, icon.toLowerCase()));
}

/** Tensor shapes, signatures and other code-like strings are set in the theme's mono face. */
export function isCodeLike(text: string): boolean {
  return /[\[\]=→<>()]/.test(text) && !text.includes('$');
}

/** Edge labels only switch to mono for pure tensor shapes such as `[B, T, D]`. */
export function isTensorShape(text: string): boolean {
  return /^\[[^$]*\]$/.test(text.trim());
}

function measureLine(
  text: string,
  fontSize: number,
  minHeight: number,
  bold = false,
  kind: FontKind = 'sans'
): ContentLine {
  const m = measureRichLine(text, fontSize, bold, kind);
  return { text, width: m.width, height: Math.max(minHeight, m.height) };
}

const sumHeights = (lines: ContentLine[]) => lines.reduce((sum, l) => sum + l.height, 0);

export function measureNodeContent(node: NodeSpec): NodeContent {
  const labelFontSize = node.shape === 'circle' ? 14 : node.shape === 'note' ? 12.5 : 13;
  const hasIcon = hasKnownIcon(node.icon);

  const labelLines = node.label
    .split('\n')
    .map((t) => measureLine(t, labelFontSize, labelFontSize * 1.28, true));
  const subLines = (node.sublabel ? node.sublabel.split('\n') : []).map((t) => {
    const mono = isCodeLike(t);
    return { ...measureLine(t, SUB_FONT_SIZE, SUB_FONT_SIZE * 1.26, false, mono ? 'mono' : 'sans'), mono };
  });
  const detailLines = (node.details ?? []).map((t) =>
    measureLine(t, DETAIL_FONT_SIZE, DETAIL_FONT_SIZE * 1.44)
  );
  const tags = (node.tags ?? []).map((text) => ({
    text,
    width: Math.max(26, Math.ceil(estimatePlainTextWidth(text, TAG_FONT_SIZE, true, 'mono') + 12)),
  }));

  const headerHeight =
    sumHeights(labelLines) + (subLines.length > 0 ? 3 + sumHeights(subLines) : 0);
  const detailsHeight = detailLines.length > 0 ? 10 + sumHeights(detailLines) : 0;
  const tagsHeight = tags.length > 0 ? (detailLines.length > 0 ? 6 : 10) + 22 : 0;

  return {
    labelFontSize,
    labelLines,
    subLines,
    detailLines,
    tags,
    hasIcon,
    headerHeight,
    width: Math.max(
      0,
      ...labelLines.map((l, i) => l.width + (i === 0 && hasIcon ? 20 : 0)),
      ...subLines.map((l) => l.width),
      ...detailLines.map((l) => l.width + 14),
      tags.reduce((sum, t) => sum + t.width, 0) + Math.max(0, tags.length - 1) * TAG_GAP
    ),
    height: headerHeight + detailsHeight + tagsHeight,
  };
}
