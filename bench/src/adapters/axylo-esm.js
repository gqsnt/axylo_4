// Axylo through its tree-shaken public subpaths (axylo/charts/<kind> with features/stream, features/zoom and
// features/tooltip), one minified ESM bundle per kind built with the release recipe (bench/build.mjs), so a single
// chart is compared at the bytes a bundler would ship. The full script-tag build is axylo-svg.
import { axyloAdapter } from './axylo-common.js';
export default axyloAdapter('axylo-esm', { renderer: 'svg', build: 'release' }, { esm: true });
