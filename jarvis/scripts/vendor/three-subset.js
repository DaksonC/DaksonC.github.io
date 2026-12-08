// Entry of assets/vendor/three-subset.min.js (npm run build:vendor). Only what assets/js/scene-3d.js uses: esbuild
// keeps these classes and what they depend on, and drops the rest of three.js.
export {
  AdditiveBlending,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
