# PaperFig YAML DSL Reference

PaperFig figures are plain, Git-friendly YAML files that compile deterministically into **100% pure native SVG** and **true vector PDF**.

A PaperFig YAML document uses **one** of three root modes:
1. **Architecture / Pipeline Diagram** (`nodes:` + optional `groups:` & `edges:`)
2. **Native Scientific Plot** (`plot:`)
3. **Multi-Panel Composite Figure** (`panels:` + optional `panelLayout:`) mixing diagrams and plots

---

## Top-Level Fields

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | — | Optional centered figure header (supports inline `$LaTeX$`) |
| `subtitle` | `string` | — | Optional secondary line below title |
| `caption` | `string` | — | Shown on plots/composites and embedded in `--latex` `\begin{figure}` snippet |
| `theme` | `ThemeId` | `neurips` | Paper: `neurips`, `cvpr-vivid`, `nature`, `ieee`, `minimal-mono`, `handdrawn-paper` · README: `github-light`, `github-dark`, `stripe-clean`, `vercel-dark`, `blueprint`, `chalkboard` |
| `cardStyle` | `CardStyle` | from theme | `soft-tint`, `header-band`, `left-accent`, `editorial`, `sketch`, `glass` |
| `direction` | `LR \| TB \| RL \| BT` | `LR` | Global ELK layered layout direction |
| `padding` | `number` | `32` | Outer canvas margin in px (8–120) |
| `spacing` | `{ node, layer, group }` | `24, 38, 18` | Layout spacing in px (`node` 10–200, `layer` 16–260, `group` 12–100) |
| `widthMode` | `WidthMode` | `auto` | Physical width preset for vector PDF & LaTeX: `auto`, `single-col` (3.25 in), `nature-single` (89 mm), `neurips-text` (5.5 in), `double-col` (6.75 in), `nature-double` (183 mm) |

---

## Mode 1 — Architecture & Pipeline Diagrams

### Nodes

```yaml
nodes:
  - id: attn
    label: Cross-Attention
    sublabel: '$\mathrm{Softmax}(QK^\top / \sqrt{d_k})V$'
    shape: stack       # rounded | box | pill | stack | tensor | cylinder | diamond | circle | note
    role: attention    # input | encoder | attention | decoder | output | loss | memory | freeze | accent | neutral
    badge: "×N"        # Optional micro-pill at top-right corner
    group: g_fusion    # Optional parent group id
    pos: [240, 120]    # Optional manual coordinate override
    dashed: false
    icon: cpu          # cpu brain database shield terminal wifi usb search bell cloud code layers lock chart spark globe server tablet
    details:           # Optional bullet lines under the title
      - Pre-LN + SwiGLU
    tags: [AdaLN]      # Optional monospace chips
    color: "#EBF4FF"   # Optional fill override; also `stroke` and `textColor` (literal CSS colors only)
```

### Inline LaTeX Math

Wrap any TeX expression in single dollar signs `$...$` inside `title`, `subtitle`, `caption`, plot labels, panel titles, or any node/group/edge text (except `badge` and `tags`). Write `\$` for a literal dollar sign.
PaperFig compiles LaTeX via MathJax directly into **pure SVG `<path>` elements** with zero `<foreignObject>` or webfont dependencies — rendering identically in GitHub READMEs, LaTeX PDFs, Illustrator, and Inkscape.

> **YAML tip:** Always wrap strings containing LaTeX backslashes in **single quotes** (`'$\mathcal{L}_{\text{CE}}$'`) so YAML preserves backslashes verbatim.

### Groups

```yaml
groups:
  - id: g_fusion
    label: Fusion Block
    badge: "×6"
    role: attention
    style: dashed      # dashed | solid | subtle
    parent: g_outer    # Optional nested parent group
    direction: TB      # Optional inner layout direction (mix LR outer + TB inner for compact 2D cards)
```

### Edges

```yaml
edges:
  - from: tok
    to: add1
    label: Residual
    step: 1            # Optional circled execution step badge (① outlined on ieee/nature, solid on mono/neurips)
    style: dashed      # solid | dashed | dotted
    curve: curved      # orthogonal | curved | straight
    arrow: end         # end | both | none
    role: loss         # Optional semantic accent color
    fromSide: bottom   # auto | top | bottom | left | right
    toSide: bottom
    arc: 52            # Positive = bow down/right, Negative = bow up/left
```

---

## Mode 2 — Native Pure-SVG Scientific Plots (`plot:`)

Declare publication-grade charts sharing all 12 PaperFig themes and inline `$LaTeX$` math.

Supported `kind` values: `bar`, `grouped-bar`, `line`, `scatter`.

```yaml
title: Retrieval helps most with limited supervision
theme: neurips
plot:
  kind: grouped-bar          # bar | grouped-bar | line | scatter
  width: 720                 # Optional canvas width in px (auto-fits inside panels)
  height: 440                # Optional canvas height in px
  orientation: vertical      # vertical | horizontal (for kind: bar)
  xLabel: 'Labeled examples $n$'
  yLabel: Validation accuracy
  xScale: linear             # linear | log (numeric line/scatter)
  yScale: linear             # linear | log
  yDomain: [0, 100]          # Optional explicit [min, max]; otherwise nice-number auto ticks
  yUnit: '%'                 # Optional tick suffix (also xUnit, yFormat: '1f' | '2f' | '%')
  grid: true
  showValues: false          # Default true for bar, false for grouped-bar/line/scatter
  legend: top                # top | right | inside-tr | inside-tl | inside-br | inside-bl | none
  baseline:
    value: 88
    label: Full data
    axis: y                  # y | x
    style: dashed            # dashed | dotted
  annotations:
    - { x: '64', y: 82, text: 'Knee', dx: 0, dy: -16, role: encoder }
  categories: ['8', '16', '32', '64']
  series:
    - name: Baseline
      role: input
      values: [43, 55, 66, 73]
      errors: [3.4, 2.6, 2.1, 1.6]
    - name: 'Ours ($k=8$)'
      role: encoder
      highlight: true
      values: [63, 71, 78, 82]
      errors: [2.2, 1.9, 1.5, 1.2]
```

- **`bar`**: uses `bars: [{ label, value, error?, role?, highlight?, valueLabel? }]`.
- **`line` / `scatter`**: uses `series: [{ name, role?, style?, marker?: 'circle'|'square'|'triangle'|'diamond'|'none', connect?, points: [{ x, y, error?, band?: [low, high], label?, size?, highlight? }] }]`.

---

## Mode 3 — Multi-Panel Composite Figures (`panels:`)

Compose publication-ready `(a)`, `(b)`, `(c)` academic or README figures combining architecture diagrams and scientific plots in an aligned grid with automatically scoped `<defs>` IDs and per-panel collision auditing.

```yaml
title: Sparse Cross-Modal Routing — Overview & Results
caption: '(a) Architecture. (b) Ablation over $k$. (c) Pareto frontier.'
theme: neurips
widthMode: double-col

panelLayout:
  columns: 2                 # 1..6 (defaults to min(panels.length, 3) or 2)
  gap: 20                    # Gap between panels in px (8..80)
  labelStyle: lower-paren    # Optional; defaults to lower-bold ("a") on nature, lower-paren ("(a)") elsewhere
  labelPosition: top         # Optional: top | bottom (defaults to bottom on ieee per IEEEtran subfig)
  frame: none                # Optional: none | subtle | card (defaults to none on all paper themes, subtle on README)
  alignHeights: true         # Equalize outer panel heights within each row

panels:
  - id: arch
    title: 'Router Architecture'
    colSpan: 2               # Span multiple columns (e.g. full-width top diagram)
    nodes: [ ... ]
    edges: [ ... ]
  - id: ablation
    title: 'Budget Ablation ($k$)'
    plot: { kind: grouped-bar, ... }   # Omit plot.width to auto-fill column width cleanly
  - id: pareto
    title: 'Accuracy vs. Latency'
    plot: { kind: scatter, ... }
```
