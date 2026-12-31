import * as THREE from 'three';

/**
 * World-space focus point for depth of field (Q69): the viewport writes the head bone's position here every
 * frame; the DoF effect reads it. A plain shared vector (no React state: it changes every frame).
 */
export const focusTarget = new THREE.Vector3(0, 0.8, 0);
