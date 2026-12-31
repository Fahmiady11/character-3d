// Dump the default rig (dims, bone rest positions, sockets) to tools/blender/rig.json so the
// Blender part scripts model at exactly the dims three.js uses. Runs src/rig through Vite's
// SSR loader (no extra deps). Coordinates are three.js character space: +Y up, faces +Z, left = +X.
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const out = join(here, 'rig.json');

const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const { buildSkeleton, BONE_NAMES, BONE_PARENT } = await server.ssrLoadModule('/src/rig/index.ts');
  const { createDefaultConfig } = await server.ssrLoadModule('/src/config/defaults.ts');
  const { clayFacePlate } = await server.ssrLoadModule('/src/parts/body/common.ts');
  const rig = buildSkeleton(createDefaultConfig().proportions);
  rig.root.updateMatrixWorld(true);
  const r6 = (n) => Math.round(n * 1e6) / 1e6;
  const v3 = (v) => [r6(v.x), r6(v.y), r6(v.z)];
  const bones = {};
  for (const id of BONE_NAMES) {
    const b = rig.bones[id];
    bones[id] = { name: b.name, parent: BONE_PARENT[id], position: v3(b.getWorldPosition(b.position.clone())) };
  }
  const sockets = {};
  for (const [id, s] of Object.entries(rig.sockets)) {
    const bone = rig.bones[s.bone];
    const p = bone.position.clone().setFromMatrixPosition(s.matrix).applyMatrix4(bone.matrixWorld);
    sockets[id] = { bone: s.bone, position: v3(p) };
  }
  const dims = Object.fromEntries(Object.entries(rig.dims).map(([k, v]) => [k, r6(v)]));
  const fp = clayFacePlate(rig.dims);
  const facePlate = { side: r6(fp.side), centerY: r6(fp.centerY) }; // Head-bone local
  const json = { space: 'three: +Y up, faces +Z, left=+X, metres', proportions: rig.proportions, dims, bones, sockets, facePlate };
  writeFileSync(out, JSON.stringify(json, null, 2) + '\n');
  console.log(`wrote ${out}`);
} finally {
  await server.close();
}
