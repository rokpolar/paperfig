# PaperFig YAML DSL Reference

PaperFig diagrams are plain, Git-friendly YAML files that compile deterministically into pure native SVG and true vector PDF.

## Top-Level Fields

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `title` | `string` | — | Optional centered figure header |
| `subtitle` | `string` | — | Optional secondary line below title |
| `caption` | `string` | — | Used in Paper Preview and `\begin{figure}` export |
| `theme` | `ThemeId` | `neurips` | Paper: `neurips`, `cvpr-vivid`, `nature`, `ieee`, `minimal-mono`, `handdrawn-paper` · README: `github-light`, `github-dark`, `stripe-clean`, `vercel-dark`, `blueprint`, `chalkboard` |
| `cardStyle` | `CardStyle` | from theme | `soft-tint`, `header-band`, `left-accent`, `editorial`, `sketch`, `glass` |
| `direction` | `LR \| TB \| RL \| BT` | `LR` | Global ELK layered layout direction |
| `padding` | `number` | `32` | Outer canvas margin in px (8–120) |
| `spacing` | `{ node, layer, group }` | `24, 38, 18` | Layout spacing in px (node 10–200, layer 16–260, group 12–100; very small values are raised to a legible minimum) |
| `widthMode` | `auto \| single-col \| double-col` | `auto` | Hint for LaTeX snippet (`figure` vs `figure*`) |

## Nodes

```yaml
nodes:
  - id: attn
    label: Cross-Attention
    sublabel: "$\\mathrm{Softmax}(QK^\\top / \\sqrt{d_k})V$"
    shape: stack       # rounded | box | pill | stack | tensor | cylinder | diamond | circle | note
    role: attention    # input | encoder | attention | decoder | output | loss | memory | freeze | accent | neutral
    badge: "×N"        # Optional micro-pill at top-right corner
    group: g_fusion    # Optional parent group id
    pos: [240, 120]    # Optional manual override (written automatically when dragging on canvas)
    dashed: false
    icon: cpu          # Optional: cpu brain database shield terminal wifi usb search bell cloud code layers lock chart spark globe server tablet
    details:           # Optional bullet lines under the title
      - Pre-LN + SwiGLU
    tags: [AdaLN]      # Optional monospace chips
    color: "#EBF4FF"   # Optional fill override; also `stroke` and `textColor`. Literal CSS colors only
```

### Inline LaTeX Math

Wrap any TeX expression in single dollar signs `$...$` inside `title`, `subtitle`, or any node, group, or edge text except `badge` and `tags`. Write `\$` for a literal dollar sign.
PaperFig compiles LaTeX via MathJax directly into **pure SVG `<path>` elements** with zero `<foreignObject>` or webfont dependencies — so equations render identically in GitHub READMEs, LaTeX PDFs, Illustrator, and Inkscape.

> **YAML tip:** Quote strings containing backslashes or colons, and double-escape backslashes inside double quotes (e.g. `"$\\mathcal{L}_{\\text{CE}}$"`), or use single quotes (`'$\mathcal{L}_{\text{CE}}$'`).

## Groups

```yaml
groups:
  - id: g_fusion
    label: Fusion Block
    badge: "×6"
    role: attention
    style: dashed      # dashed | solid | subtle
    parent: g_outer    # Optional nested group
    direction: TB      # Optional layout direction for this group's contents
```

## Edges

```yaml
edges:
  - from: tok
    to: add1
    label: Residual
    style: dashed      # solid | dashed | dotted
    curve: curved      # orthogonal | curved | straight
    arrow: end         # end | both | none
    role: loss         # Optional semantic accent color
    fromSide: bottom   # auto | top | bottom | left | right
    toSide: bottom
    # An edge whose from and to are the same node is drawn as a loop
    arc: 52            # Positive = bow down/right, Negative = bow up/left
```
