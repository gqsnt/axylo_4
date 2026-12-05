# Theming

Copy the package's `dist/style.css` to a same-origin URL and link it in the document head. A bundler can also extract the `axylo/style.css` export into an external stylesheet. Each shadow root that contains charts needs the stylesheet in that root. Use the factories in `axylo/features/external-css` when the host supplies the CSS. `axylo/axylo.css` is the complete stylesheet, the same as `axylo/style.css`, and covers those factories. `axylo/base.css` is a lean base stylesheet: it carries the theme tokens and the chart's base styles but no feature styles, so use it with the default features, which adopt their own CSS.

## The custom properties

[table: theme tokens](../data/tokens.mjs)

[example: theme-tokens](../examples/theme-tokens.html)

## One colour per series

Set `color` on the series. Give a series the same colour in every view where its identity should carry over.

[example: theme-colors](../examples/theme-colors.html)

[example: wide-keys](../examples/wide-keys.html)

## Dark mode

Set `color-scheme` on a chart ancestor to match your page controls.

[example: theme-toggle](../examples/theme-toggle.html)

## The default palette

[table: palette](../../../packages/axylo/src/theme/palette.ts)

## Internal properties

[table: internal tokens](../data/tokens.mjs)
