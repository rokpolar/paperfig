import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { layoutDiagram } from '../src/core/layout';
import { computePdfPageSize, exportVectorPdf, WIDTH_MODE_PT } from '../src/export/pdf';
import { parseOk } from './helpers';

const CLI = path.resolve('dist-cli/index.js');

function readMediaBox(pdf: Buffer): [number, number, number, number] {
  const text = pdf.toString('latin1');
  const m = text.match(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/);
  if (!m) throw new Error('PDF missing /MediaBox');
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

describe('true vector PDF export', () => {
  it('computes exact academic publication column widths in points', async () => {
    const layout = await layoutDiagram(
      parseOk(fs.readFileSync(path.resolve('examples/multimodal-paper.yaml'), 'utf-8')).spec
    );
    for (const [mode, expectedPt] of Object.entries(WIDTH_MODE_PT)) {
      const page = computePdfPageSize(layout, mode as keyof typeof WIDTH_MODE_PT);
      expect(page.widthPt).toBeCloseTo(expectedPt, 1);
      expect(page.heightPt).toBeCloseTo((expectedPt * layout.height) / layout.width, 1);
    }
  });

  it('exports architecture diagram, standalone plot, and 3-panel composite as valid vector PDFs', async () => {
    const examples = [
      'examples/multimodal-paper.yaml',
      'examples/ablation-plot.yaml',
      'examples/neurips-composite.yaml',
    ];
    for (const file of examples) {
      const { spec } = parseOk(fs.readFileSync(path.resolve(file), 'utf-8'));
      const layout = await layoutDiagram(spec);
      const { buffer, page } = await exportVectorPdf(layout, {
        widthModeOverride: 'neurips-text',
      });
      expect(buffer.subarray(0, 5).toString('ascii'), file).toBe('%PDF-');
      expect(buffer.toString('latin1').trimEnd().endsWith('%%EOF'), file).toBe(true);
      expect(buffer.length, file).toBeGreaterThan(2000);
      const [, , w, h] = readMediaBox(buffer);
      expect(w).toBeCloseTo(page.widthPt, 0);
      expect(h).toBeCloseTo(page.heightPt, 0);
    }
  });

  it('supports CLI --pdf, --out .pdf auto-detection, --width preset, and --latex', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'paperfig-pdf-'));
    try {
      const pdfOut = path.join(dir, 'composite.pdf');
      const stdout = execFileSync(
        process.execPath,
        [
          CLI,
          'build',
          path.resolve('examples/neurips-composite.yaml'),
          '--out',
          pdfOut,
          '--width',
          'double-col',
          '--latex',
        ],
        { encoding: 'utf-8' }
      );
      expect(stdout).toContain('486');
      expect(stdout).toContain('\\begin{figure*}');
      expect(stdout).toContain('figures/composite.pdf');
      const buf = readFileSync(pdfOut);
      expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      const [, , w] = readMediaBox(buf);
      expect(w).toBeCloseTo(486, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
