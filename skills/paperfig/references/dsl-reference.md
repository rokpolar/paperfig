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
| `system` | `DesignSystemId` | — | Isolated design system: `ml-block` \| `systems-blueprint` \| `nature-editorial` \| `clean-flow` (each owns its own layout engine, primitives, plot engine, and deterministic anti-slop enforcer) |
| `theme` | `ThemeId` | `neurips` | Legacy / README theme when `system` is omitted: `neurips`, `cvpr-vivid`, `nature`, `ieee`, `minimal-mono`, `handdrawn-paper`, `github-light`, `github-dark`, `stripe-clean`, `vercel-dark`, `blueprint`, `chalkboard` |
| `wireLegend` | `WireLegendItem[]` | — | (`systems-blueprint`) Top horizontal wire-semantics legend strip: `[{ label, style, color, arrow }]` |
| `tracks` | `DataTrackSpec[]` | — | (`nature-editorial`) Multi-track parallel colored data highways: `[{ id, label, color, role, glyph }]` |
| `cardStyle` | `CardStyle` | from theme | `soft-tint`, `header-band`, `left-accent`, `editorial`, `sketch`, `glass` |
| `direction` | `LR \| TB \| RL \| BT` | `LR` | Global ELK layered layout direction |
| `padding` | `number` | `32` | Outer canvas margin in px (8–120) |
| `spacing` | `{ node, layer, group }` | `24, 38, 18` | Layout spacing in px (`node` 10–200, `layer` 16–260, `group` 12–100) |
| `widthMode` | `WidthMode` | `auto` | Physical width preset for vector PDF & LaTeX: `auto`, `single-col` (3.25 in), `nature-single` (89 mm), `neurips-text` (5.5 in), `double-col` (6.75 in), `nature-double` (183 mm) |
| `entityColors` | `Record<string, Color>` | — | Optional global Color Threading map (`{ "Ours": "#0072B2" }`) locking entity colors consistently across every panel |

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
    # System-native primitives (used when `system:` is set):
    kind: default      # op | token-grid | trapezoid | trapezoid-up | tensor-cube | strata | table | matrix-patch | vector-strip | drum | ellipsis
    tokens: ["#F4B083", "#A9D18E"]   # (ml-block) color-coded token array for kind: token-grid
    dimmed: false                     # (ml-block) dim inactive comparison node/group (opacity 0.32)
    spanGroups: [stream_c, stream_x]  # (ml-block) span shared block across 2+ parallel stream columns (MM-DiT)
    strata:                           # (systems-blueprint) zero-gap flush-stacked storage/memory tiers
      - { label: In-memory MVCC, shade: light }
      - { label: KV storage engine, shade: mid }
    table:                            # (systems-blueprint) embedded slotted KV/block table grid
      headers: ["Logical", "Physical", "State"]
      rows: [["Blk 0", "GPU #4", "Pinned"]]
    cascade: false                    # (systems-blueprint) 3-layer staggered replica card cascade
    weight: 48                        # (nature-editorial) proportional compute module scaling (e.g. block count)
    glyph: matrix                     # (nature-editorial) inline visual glyph: matrix | strip | drum | none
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
    repeat: "N ×"      # (ml-block) external side multiplier placed cleanly outside container
    dimmed: false      # (ml-block) dim inactive comparison column
    variant: column    # stack | column | zone | enclosure | pool | slab
    zoomFrom: ffn      # (ml-block) draw dashed zoom-out callout cone from source node id to this detail group
    spanNodes: [dram0, dram1]  # (systems-blueprint) cross-node dash-dot pool slicing frame over listed node ids (with variant: pool)
    tierBreak: false   # (systems-blueprint) dashed horizontal tier divider
    cascade: false     # (systems-blueprint) staggered replica enclosure cascade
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
    rail: residual     # (ml-block) left | right | residual | cond side bus routing
    track: pair        # (nature-editorial) assign edge to a named parallel colored track in `tracks:`
    recycle: false     # (nature-editorial) route as bottom dashed recycling return rail
```

---

## Mode 2 — Native Pure-SVG Scientific Plots (`plot:`)

Declare publication-grade charts sharing all 12 PaperFig themes and inline `$LaTeX$` math.

Supported `kind` values: `bar`, `grouped-bar`, `line`, `scatter`, `timeline` (systems-blueprint), `heatmap` (nature-editorial).

```yaml
title: Retrieval helps most with limited supervision
theme: neurips
plot:
  kind: grouped-bar          # bar | grouped-bar | line | scatter | timeline | heatmap
  width: 720                 # Optional canvas width in px (auto-fits inside panels)
  height: 440                # Optional canvas height in px
  orientation: vertical      # vertical | horizontal (for kind: bar)
  xLabel: 'Labeled examples $n$'
  yLabel: Validation accuracy
  y2Label: GPU Utilization (%)   # Optional secondary right Y-axis (systems-blueprint; pair with series.yAxis: right)
  y2Domain: [0, 100]
  better: higher             # Optional upright direction-of-goodness cue: higher | lower (vector arrow, PDF-safe)
  xScale: linear             # linear | log (numeric line/scatter; log disallowed on filled bars)
  yScale: linear             # linear | log
  yDomain: [0, 100]          # Optional explicit [min, max]; otherwise nice-number auto ticks
  yUnit: '%'                 # Optional tick suffix (also xUnit, y2Unit, yFormat: '1f' | '2f' | '%')
  grid: true
  showValues: false          # Default true for bar, false for grouped-bar/line/scatter
  directLabels: false        # (nature-editorial) place series names directly at right ends of line curves
  legend: top                # top | right | inside-tr | inside-tl | inside-br | inside-bl | none
  inset:                     # (systems-blueprint) in-plot zoomed inset box with dashed projection rays
    xDomain: [40, 75]
    yDomain: [40, 140]
    position: tl             # tr | tl | br | bl
    label: 'Zoom: 40-75'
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

- **`bar`**: uses `bars: [{ label, value, error?, role?, highlight?, valueLabel?, points?: number[] }]` (`points` renders deterministic beeswarm replicate dots in `nature-editorial`).
- **`grouped-bar`**: series also accepts `points?: number[][]` (per-category replicate dots).
- **`line` / `scatter`**: uses `series: [{ name, role?, style?, marker?: 'circle'|'square'|'triangle'|'diamond'|'none', connect?, yAxis?: 'left'|'right', points: [{ x, y, error?, band?: [low, high], label?, size?, highlight? }] }]`.
- **`timeline`**: (`systems-blueprint`) uses `lanes: string[]`, `blocks: [{ lane, start, end, label?, phase?: 'forward'|'backward'|'comm'|'bubble'|'prefill'|'decode'|'custom', role?, color?, hatched?, dashed? }]`, optional `markers: [{ at, label?, style?, color? }]`, and optional `dependencies: [{ fromLane, fromTime, toLane, toTime, style? }]`.
- **`heatmap`**: (`nature-editorial`) uses `rows: string[]`, `cols: string[]`, `values: (number | null)[][]`, optional `cellLabels?: (string | undefined)[][]`, `triangle?: 'full'|'lower'|'upper'`, `palette?: 'diverging'|'sequential'|'viridis'`, `valueDomain?: [min, max]`, and `colorbarLabel?: string`.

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
