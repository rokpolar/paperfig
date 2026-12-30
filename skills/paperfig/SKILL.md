---
name: paperfig
description: Generate publication-grade academic paper figures (architecture diagrams, native scientific plots, and multi-panel (a)/(b)/(c) composites) and GitHub README visuals as 100% pure native SVG and true vector PDF using PaperFig YAML DSL with deterministic zero-overlap verification. Use when asked to draw model architectures, ML pipelines, ablation/scaling plots, composite NeurIPS/Nature figures, or GitHub README diagrams.
---

# PaperFig — Academic Paper & GitHub README Figure Skill

Generate crisp, zero-overlap, **100% pure native SVG** and **true vector PDF** figures (with real vector LaTeX math, native scientific plots, multi-panel `(a)/(b)/(c)` composition, and zero `<foreignObject>`) via the `paperfig` CLI.

## Required Reading Before Drafting

1. Read [`taste-profile.md`](./taste-profile.md) in this skill directory for default aesthetic rules and golden YAML reference examples.
2. Refer to [`references/dsl-reference.md`](./references/dsl-reference.md) for the exact YAML schema across all 3 modes (`nodes`, `plot`, `panels`), 12 themes, 6 card chrome styles, 18 built-in SVG icons, PDF column width presets, and inline `$LaTeX$` quoting rules.

## Workflow (Follow Strictly)

### Step 1 — Pick Target Mode, Composition & Style
- **Choose Figure Mode**:
  - **Architecture / Pipeline (`nodes:` + `groups:` + `edges:`)**: Model blocks, systems, workflows.
  - **Scientific Plot (`plot:`)**: `bar`, `grouped-bar`, `line` (with confidence bands & log scale), or `scatter` (Pareto frontiers) sharing all 12 themes & inline `$LaTeX$`.
  - **Multi-Panel Composite (`panels:` + `panelLayout:`)**: Combine `(a)` architecture + `(b)` ablation bar chart + `(c)` scaling/Pareto curve in a single aligned grid (use `colSpan: 2` for a full-width top architecture panel and omit `plot.width` so plots auto-fill their columns cleanly!).
- **Academic Paper Mode — Choose the Exact Venue Grammar** (each theme encodes real published structural rules, not just color swaps):
  - `neurips` (**NeurIPS / ICLR / ICML** — grounded in DiT, Mamba, VAR, DPO): borderless flat pastel washes on neutral light-gray regions, crisp black arrows, frameless multi-panel grids, Seaborn Deep plot palette, sharp `rx=0` bars.
  - `cvpr-vivid` (**CVPR / ICCV / ECCV** — grounded in VGGT, SAM, ControlNet, Grounding DINO): matched-hue `1.6px` crisp strokes, dashed rounded stage boxes, 4-spine boxed plots.
  - `nature` (**Nature Portfolio** — grounded in official Nature guide + AlphaFold 3, GNoME, scGPT): Helvetica sans-serif, sharp `rx=0` `0.75px` hairline boxes, **frameless bold lowercase `a`, `b`, `c`** (no parens!), gridless opaque NPG bars, capless error whiskers, frameless legends.
  - `ieee` (**IEEE TPAMI / TC & SOSP / OSDI** — grounded in official IEEE guide + vLLM, IEEE TC/TPAMI): STIX serif, sharp 90° schematics, title-breaks-top-border frames, **centered `(a)/(b)` captions below panels**, 4-spine dashed-grid plots, true SVG hatched B&W print bars, hollow+filled markers, optional circled `step:` edge numbers.
  - `minimal-mono` (**MIT Press / MetaDB / Tufte**): pure monochrome (crimson strictly on `loss`), open top-rule section headers (no box cages), sharp 90° hairlines, open chevron (`>`) arrows, hatched B&W plots.
  - Export directly to vector PDF with exact venue column presets: `--width single-col` (3.25 in), `nature-single` (89 mm), `neurips-text` (5.5 in), `double-col` (6.75 in), `nature-double` (183 mm).
- **GitHub README Mode** (repository / docs):
  - Themes: `github-light` / `github-dark` (dual `<picture>`), `stripe-clean` (`left-accent`), `vercel-dark` (`glass`), `blueprint` (engineering grid), `chalkboard` (dark sketch).
  - Prefer `--readme-dual` so Light and Dark SVGs switch automatically via `<picture>`.

### Step 2 — Author Compact 2D PaperFig YAML
Write a `.yaml` source file (e.g., `docs/diagrams/architecture.yaml` or `figures/fig1.yaml`):
- **Anti-Slop Publication Rules (CRITICAL — Make It Look Like TikZ / Illustrator, NOT an AI SaaS Dashboard!)**:
  - **NEVER use `cardStyle: left-accent`, `glass`, or `header-band` for academic papers or clean technical diagrams** — vertical left color bars and glowing SaaS cards look like generic AI slop. Stick to the default flat hairline **`soft-tint`** chrome (`neurips`, `nature`, `ieee`, `minimal-mono`, `github-light`, `github-dark`).
  - **Do NOT put UI icons (`icon:`) on academic paper figures** — real NeurIPS / CVPR / OSDI / Nature figures use crisp geometry (`rounded`, `box`, `stack`, `tensor`, `cylinder`, `diamond`, `circle`) and math (`$Q, K, V$`, `$\oplus$`), not app icons.
  - **Default to `minimal` text density**: Concise 2–4 word `label` + optional short `sublabel` (or math formula). **Omit `details:` bullet walls and `tags:` pill clouds** unless the user explicitly asks for a dense engineering spec sheet.
  - **Skip marketing `title`/`subtitle` banners on standalone paper figures**: Real LaTeX papers carry the title in `\caption{...}` below the figure.
  - **Avoid skinny 6–7 column horizontal noodles!** Target ~**1.6:1 – 2.8:1** aspect ratio by organizing outer macro-stages horizontally (`direction: LR`, 3–4 groups) and stacking internal steps vertically inside each group (`group.direction: TB`).
- Wrap strings containing LaTeX backslashes in **single quotes** (e.g., `'$\mathrm{Softmax}(QK^\top/\sqrt{d_k})V$'`) so YAML preserves backslashes verbatim.
- Use semantic `role` values (`input`, `encoder`, `attention`, `decoder`, `output`, `loss`, `memory`, `freeze`, `accent`, `neutral`) rather than raw hex colors.
- For residual skip connections, gradient flows, or retry loops, use:
  ```yaml
  - from: src
    to: dst
    label: Residual
    style: dashed
    curve: curved
    fromSide: bottom   # use top + negative arc if both nodes sit on the top row
    toSide: bottom
    arc: 52
  ```

### Step 3 — Mandatory Self-Verification Loop (`paperfig check`)
Always run the deterministic verifier before finalizing (works on diagrams, plots, and multi-panel composites):

```bash
paperfig check <figure.yaml> --json
```

Verify:
- `"ok": true`
- `"warnings": []`
- `"collisions.totalIssues": 0` (zero overlaps, detached edges, or clipped labels across all panels)
- Aim for `"score" >= 85`.

If `"ok"` is `false`, inspect the exact collision entries, adjust `fromSide`/`toSide`/`arc`, grouping, legend placement, or spacing, and re-run `paperfig check` until `"ok": true`.

### Step 4 — Build Final Assets
- **Academic Paper — True Vector PDF + LaTeX `\begin{figure}` snippet**:
  ```bash
  paperfig build <figure.yaml> --theme neurips --out figures/fig1.pdf --width double-col --latex
  ```
- **Academic Paper — Pure Native SVG**:
  ```bash
  paperfig build <figure.yaml> --theme neurips --out figures/fig1.svg --latex
  ```
- **GitHub README — Light + Dark Dual SVG + `<picture>` Markdown**:
  ```bash
  paperfig build <figure.yaml> --readme-dual --out docs/assets
  ```
- **Custom Theme / Card Chrome Override**:
  ```bash
  paperfig build <figure.yaml> --theme stripe-clean --style left-accent --out docs/assets/arch.svg
  ```
