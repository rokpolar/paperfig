import { CardStyle, DiagramLayout, ThemeId, WidthMode } from '../core/schema';
import { escapeXml } from '../core/math';
import { renderDiagramToSvg } from '../core/renderer';

export interface GithubReadmeExport {
  lightSvg: string;
  darkSvg: string;
  markdownSnippet: string;
  lightFilename: string;
  darkFilename: string;
}

export function exportStandaloneSvg(
  layout: DiagramLayout,
  opts: { idPrefix?: string; themeOverride?: ThemeId; cardStyleOverride?: CardStyle; transparent?: boolean } = {}
): string {
  const svg = renderDiagramToSvg(layout, {
    idPrefix: opts.idPrefix,
    themeOverride: opts.themeOverride,
    cardStyleOverride: opts.cardStyleOverride,
    transparent: opts.transparent ?? false,
    interactive: false,
    cleanForExport: true,
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`;
}

export function slugifyFilename(title?: string): string {
  if (!title) return 'architecture';
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'architecture';
}

export function exportGithubReadmeBundle(
  layout: DiagramLayout,
  opts: {
    basePath?: string;
    name?: string;
    transparent?: boolean;
    lightTheme?: ThemeId;
    darkTheme?: ThemeId;
    cardStyleOverride?: CardStyle;
  } = {}
): GithubReadmeExport {
  const name = opts.name || slugifyFilename(layout.spec.title);
  const basePath = (opts.basePath ?? 'docs/assets').replace(/\/+$/, '').replace(/^\.(\/|$)/, '');
  const srcPrefix = basePath ? `./${basePath}/` : './';
  const lightFilename = `${name}-light.svg`;
  const darkFilename = `${name}-dark.svg`;

  const lightSvg = exportStandaloneSvg(layout, {
    themeOverride: opts.lightTheme ?? 'github-light',
    cardStyleOverride: opts.cardStyleOverride,
    transparent: opts.transparent ?? false,
  });

  const darkSvg = exportStandaloneSvg(layout, {
    themeOverride: opts.darkTheme ?? 'github-dark',
    cardStyleOverride: opts.cardStyleOverride,
    transparent: opts.transparent ?? false,
  });

  const alt = escapeXml(layout.spec.title || 'Architecture Diagram');
  const markdownSnippet = `<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="${srcPrefix}${darkFilename}" />
    <source media="(prefers-color-scheme: light)" srcset="${srcPrefix}${lightFilename}" />
    <img alt="${alt}" src="${srcPrefix}${lightFilename}" width="100%" />
  </picture>
</p>`;

  return {
    lightSvg,
    darkSvg,
    markdownSnippet,
    lightFilename,
    darkFilename,
  };
}

export function generateLatexFigureSnippet(
  layout: DiagramLayout,
  filename = 'figures/architecture.pdf',
  widthModeOverride?: WidthMode
): string {
  const caption =
    layout.spec.caption ||
    layout.spec.title ||
    'Overview of the proposed architecture.';
  const label = `fig:${slugifyFilename(layout.spec.title)}`;
  const mode = widthModeOverride ?? layout.spec.widthMode ?? 'auto';
  const isDouble =
    mode === 'double-col' ||
    mode === 'nature-double' ||
    (mode === 'auto' && layout.width > 580);
  const env = isDouble ? 'figure*' : 'figure';

  return `\\begin{${env}}[t]
  \\centering
  \\includegraphics[width=\\linewidth]{${filename}}
  \\caption{${caption}}
  \\label{${label}}
\\end{${env}}`;
}
