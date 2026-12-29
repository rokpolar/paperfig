import PDFDocument from 'pdfkit';
import SVGtoPDF from 'svg-to-pdfkit';
import { CardStyle, DiagramLayout, ThemeId, WidthMode } from '../core/schema';
import { renderDiagramToSvg } from '../core/renderer';

/** Exact academic venue column widths in PDF points (72 pt = 1 in, 25.4 mm = 1 in). */
export const WIDTH_MODE_PT: Record<Exclude<WidthMode, 'auto'>, number> = {
  'single-col': 3.25 * 72, // 234 pt — IEEE / ACL / CVPR single column
  'nature-single': (89 / 25.4) * 72, // ~252.28 pt — Nature 89 mm single column
  'neurips-text': 5.5 * 72, // 396 pt — NeurIPS / ICLR standard text width
  'double-col': 6.75 * 72, // 486 pt — IEEE / ACL / CVPR double column
  'nature-double': (183 / 25.4) * 72, // ~518.74 pt — Nature 183 mm double column
};

export interface PdfPageSize {
  mode: WidthMode;
  widthPt: number;
  heightPt: number;
  widthInches: number;
  heightInches: number;
}

export interface PdfExportOptions {
  themeOverride?: ThemeId;
  cardStyleOverride?: CardStyle;
  transparent?: boolean;
  widthModeOverride?: WidthMode;
}

export function computePdfPageSize(
  layout: DiagramLayout,
  widthModeOverride?: WidthMode
): PdfPageSize {
  const mode: WidthMode = widthModeOverride ?? layout.spec.widthMode ?? 'auto';
  const aspect = layout.height / Math.max(1, layout.width);
  const rawWidthPt = mode === 'auto' ? layout.width * 0.75 : WIDTH_MODE_PT[mode];
  const widthPt = Number(rawWidthPt.toFixed(2));
  const heightPt = Number((rawWidthPt * aspect).toFixed(2));
  return {
    mode,
    widthPt,
    heightPt,
    widthInches: Number((widthPt / 72).toFixed(2)),
    heightInches: Number((heightPt / 72).toFixed(2)),
  };
}

function mapSvgFontToPdfStandard(family: string, bold: boolean, italic: boolean): string {
  const lower = (family || '').toLowerCase();
  const isMono =
    lower.includes('mono') ||
    lower.includes('menlo') ||
    lower.includes('consolas') ||
    lower.includes('courier');
  if (isMono) {
    if (bold && italic) return 'Courier-BoldOblique';
    if (bold) return 'Courier-Bold';
    if (italic) return 'Courier-Oblique';
    return 'Courier';
  }

  const isSerif =
    lower.includes('serif') && !lower.includes('sans-serif')
      ? true
      : lower.includes('stix') || lower.includes('times') || lower.includes('georgia');
  if (isSerif) {
    if (bold && italic) return 'Times-BoldItalic';
    if (bold) return 'Times-Bold';
    if (italic) return 'Times-Italic';
    return 'Times-Roman';
  }

  if (bold && italic) return 'Helvetica-BoldOblique';
  if (bold) return 'Helvetica-Bold';
  if (italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/**
 * Exports a DiagramLayout (diagram, plot, or multi-panel composite) as a true vector PDF.
 * - Uses Standard 14 embedded PDF fonts (zero Type 3 fonts, searchable text)
 * - MathJax equations are already pure vector <path> outlines
 * - Arrowheads are emitted as explicit inline vector polygons so every PDF viewer renders them identically
 */
export async function exportVectorPdf(
  layout: DiagramLayout,
  opts: PdfExportOptions = {}
): Promise<{ buffer: Buffer; page: PdfPageSize }> {
  const page = computePdfPageSize(layout, opts.widthModeOverride);
  const svg = renderDiagramToSvg(layout, {
    themeOverride: opts.themeOverride,
    cardStyleOverride: opts.cardStyleOverride,
    transparent: opts.transparent ?? false,
    interactive: false,
    cleanForExport: true,
    inlineArrowheads: true,
  });

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [page.widthPt, page.heightPt],
      margin: 0,
      compress: true,
      info: {
        Title: layout.spec.title ?? 'PaperFig Figure',
        Creator: 'PaperFig',
        Producer: 'PaperFig Vector PDF Exporter',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      SVGtoPDF(doc, svg, 0, 0, {
        width: page.widthPt,
        height: page.heightPt,
        preserveAspectRatio: 'xMidYMid meet',
        assumePt: false,
        fontCallback: (family: string, bold: boolean, italic: boolean) =>
          mapSvgFontToPdfStandard(family, bold, italic),
      });
      doc.end();
    } catch (err) {
      reject(err);
    }
  });

  return { buffer, page };
}
