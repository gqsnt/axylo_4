# Lollipop charts

Compare one value per category with a stem and a dot. It uses less ink than a [bar chart](bar.md), which helps when there are many categories.

## Options

Pass `categories` with one `values` column, or `series` for several groups of dots that share the same stems. Use a numeric `x` column instead of `categories` when the positions are numbers. With `orientation: "horizontal"` the category names run down the side, where long labels have room. Missing values leave a gap and are reported through a diagnostic.

[example: lollipop-basic](../examples/lollipop-basic.ts)
