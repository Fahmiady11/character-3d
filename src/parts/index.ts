// Importing this module registers every preset (side-effect imports).
import './body';
import './clothing';
import './accessories';
import './glb'; // after procedural presets (GLB pilots fall back to them)

export * from './types';
export * from './registry';
export * from './rigidBind';
export * from './materials';
export * as geometry from './geometry';
export * from './glb';
