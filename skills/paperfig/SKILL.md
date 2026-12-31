---
name: paperfig
description: Generate publication-grade academic paper figures and clean portfolio/engineering-blog architecture diagrams across 4 independent design systems (ml-block, systems-blueprint, nature-editorial, clean-flow) plus GitHub README visuals as 100% pure native SVG and true vector PDF with deterministic collision verification. Use when creating architecture diagrams, portfolio pipelines, scientific plots, multi-panel paper figures, or GitHub README diagrams.
---

# PaperFig — Publication & README Figure Skill

Compile declarative YAML into **100% pure native SVG** and **true vector PDF** (vector LaTeX `$...$`, native plots, multi-panel layouts, zero `<foreignObject>`) via the `paperfig` CLI.

## References
- [`taste-profile.md`](./taste-profile.md) — visual summary & sample YAML for the 3 design systems.
- [`references/dsl-reference.md`](./references/dsl-reference.md) — full YAML DSL (`nodes`, `plot`, `panels`, `widthMode`, `$LaTeX$` quoting).

## 1. Pick a Design System (`system:`)
Each system has its own layout engine, primitives, and anti-slop compiler (or omit `system:` and use `theme: github-light` + `--readme-dual` for GitHub READMEs):

- **`ml-block`** *(NeurIPS / ICLR / CVPR)* — pastel pills, vertical stacks, residual/conditioning rails, optional `zoomFrom` callout cones, `spanGroups` dual-stream blocks, `token-grid`, `tensor-cube`, Seaborn plots.
- **`systems-blueprint`** *(OSDI / SOSP / NSDI / IEEE)* — sharp `0px` enclosures, `strata`, slotted `table`, `cascade`, orthogonal buses, `wireLegend`, optional cross-node `pool` frames, `timeline` schedules, hatched B&W-safe plots (`inset`, `y2Label`).
- **`nature-editorial`** *(Nature / Science)* — Helvetica hairlines, proportional `weight:` modules, optional multi-track `tracks:` highways, `recycle:` loops, inline `drum`/`matrix`/`strip` glyphs, gridless plots (`points:` replicates, `heatmap`, `directLabels`, `significance`).
- **`clean-flow`** *(Portfolios / Engineering Blogs / Notion / READMEs)* — 5-second scannable minimalist architecture & pipelines (Anthropic/Linear/Vercel aesthetic, zero AI slop): clean numbered stage swimlanes (`01`..`04`, `LR` or `TB`), crisp rounded cards with quiet semantic accents, smooth `r=10` connectors with pill labels & dark step badges, `drum`/`strata`/`table`, modern rounded-bar & line plots.

## 2. Compose Freely for the Project
Shape the figure to fit the project's actual story—**there is no fixed template**:
- Use a single focused diagram, a standalone plot, or a multi-panel `panels:` layout—whichever communicates the project most clearly.
- Reach for advanced primitives (`zoomFrom`, `dimmed`, `tracks`, `pool`, `timeline`, `heatmap`, `better`, `entityColors`) **only when they clarify real structure or data**, never as a checklist to fill.
- Ground every module name and number in real project artifacts (never invent benchmarks or filler baselines).
- Let the compiler enforce house style: avoid SaaS chrome (`icon:`, `tags:`, `badge:`, promotional `subtitle:`, `cardStyle: left-accent`/`glass`), keep labels concise, wrap `$LaTeX$` strings in single quotes, and avoid log-scale filled bars or diverging heatmap domains not symmetric around 0.

## 3. Check & Build
```bash
# Deterministic collision, style, and correctness verification
paperfig check <figure.yaml> --json

# Export pure SVG or true vector PDF (+ optional --latex snippet)
paperfig build <figure.yaml> --out figures/fig1.svg
paperfig build <figure.yaml> --out figures/fig1.pdf --latex

# GitHub README dual light/dark SVGs
paperfig build <figure.yaml> --readme-dual --out docs/assets
```

Iterate until `paperfig check --json` returns `"ok": true` and `"collisions.totalIssues": 0` (also glance at `correctnessAudit.suggestions`). If visual inspection is available, check the rendered output once to catch crowding and stop once it reads cleanly.
