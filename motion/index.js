// Motion: scroll scenes, scroll reveal, page transitions, reduced motion.
// CSS: motion/compositions/scene.css, motion/utilities/reveal.css,
// motion/transitions/*/*.css (pick one), motion/carry.css (or this one),
// motion/utilities/entrance.css

// Scroll scenes (pair with motion/compositions/scene.css)
export { default as ScrollScene } from './components/ScrollScene.svelte';
export { scrollScene, lerp, phase, clamp01, ease } from './scroll-scene.js';

// Page transitions (pair with one motion/transitions/*/*.css)
export { segueTransitions, segue } from './segue.js';
export { default as PaintOverMasks } from './components/PaintOverMasks.svelte';
export { default as DotsRadialMasks } from './components/DotsRadialMasks.svelte';
export { default as DotsSweepMasks } from './components/DotsSweepMasks.svelte';
export { default as GridSquaresMasks } from './components/GridSquaresMasks.svelte';

// Quiet page transitions: the clicked picture travels (pair with motion/carry.css)
export { carryTransitions } from './carry.js';

// Scroll reveal (pair with motion/utilities/reveal.css)
export { reveal } from './reveal.js';

// prefers-reduced-motion as a readable store
export { prefersReducedMotion } from './reduced-motion.js';
