// Structural types shared by the kept hierarchy helpers. They lived beside the retired legacy entry
// (hierarchy.ts, core/contracts.ts); only the shapes the helpers still read are kept.

export type XValue = number | string | Date;

/** What a diagnostic did to the chart; the reader counts 'omitted' and 'changed' towards "N values not shown". */
export type DiagnosticEffect = 'none' | 'omitted' | 'changed' | 'series-disabled' | 'chart-error';

/** A helper-level diagnostic before the driver maps it onto the shell's code-first sink. */
export interface DiagnosticInput {
  readonly code: `AX${number}`;
  readonly level: 'error' | 'warning' | 'hint';
  readonly message: string;
  readonly field?: string;
  readonly rows?: readonly number[];
  readonly count?: number;
  readonly effect: DiagnosticEffect;
  readonly origin: 'call' | 'presentation';
}

export interface DiagnosticSink {
  add(d: DiagnosticInput): void;
}


/**
 * The accessible table as a chart hands it out (the same shape as the other entries' table model): headers,
 * every row by ordinal, the page size the reader pages it by, and the page holding a node's label or path.
 */
export interface TableModel {
  readonly caption: string;
  /** First entry is the path column. */
  readonly headers: readonly string[];
  readonly rowCount: number;
  readonly pageSize: number;
  /** Cells of one row as text; first cell is the row header. null outside the range. */
  row(ordinal: number): readonly string[] | null;
  /** Zero-based page holding the first node whose label or path is this value; null if there is none. */
  pageForX(x: XValue): number | null;
}

/** A nested node: `children` makes it a branch; a leaf carries `value`. */
export interface HierarchyNode {
  readonly id?: string | number;
  readonly label?: string;
  readonly value?: number | null;
  readonly children?: readonly HierarchyNode[];
}

/** A flat row: `parent` names the id of the row it belongs to; a row without a parent is a top-level node. */
export interface HierarchyRow {
  readonly id: string | number;
  readonly parent?: string | number | null;
  readonly label?: string;
  readonly value?: number | null;
}

export type HierarchyData = HierarchyNode | readonly HierarchyNode[] | readonly HierarchyRow[];

export interface HierarchyMessages {
  viewAsTable: string;
  hideTable: string;
  noData: string;
  invalidValue: string;
  empty: string;
  path: string;
  depth: string;
  value: string;
  shareOfParent: string;
  shareOfRoot: string;
  /** Breadcrumb landmark name. */
  hierarchyPath: string;
  /** Read after the keys; {type} is the chart type. */
  instructions: string;
  /** Generated summary: {type}, {count} nodes, {depth} levels, {total}. */
  summary: string;
  /** Generated name when there is no title. */
  chartName: string;
  typeTreemap: string;
  typeSunburst: string;
  /** Visible on the center of a sunburst whose root is drilled: what clicking it does. */
  up: string;
  /** "more than" a value, for a total above the largest double. */
  moreThan: string;
  /** The reader's note (spec F12) when nodes or values were left out: {count}. */
  valuesNotShown: string;
  /** The reader's note when branch totals passed the largest double and read "more than" it: {count}. */
  totalsCapped: string;
  /** The reader's note when the author's value format failed and the default format is used instead. */
  formatFallback: string;
  /** Visible when the drilled node has nothing to show: {label}. */
  emptyBranch: string;
  /** Table paging (spec A4, 100 rows per page). */
  previousPage: string;
  nextPage: string;
  /** {page} of {count}. */
  pageOf: string;
}

/** Reading of one node, all strings, from the model through the same formatters everywhere. */
export interface NodeText {
  readonly index: number;
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly depth: number;
  readonly value: string;
  readonly shareOfParent: string;
  readonly shareOfRoot: string;
}

