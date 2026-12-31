// Load a v2 GLB with three's GLTFLoader (node) and verify: skinned meshes, skeleton bone names match
// src/rig/bones.ts (+ v2 finger bones from rig_fingers.json), triangle count, materials, morph targets.
//   node tools/blender/v2/verify-glb.mjs /tmp/cb-v2/character.glb [more.glb ...]
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const bonesTs = readFileSync(join(root, 'src/rig/bones.ts'), 'utf8');
const prefix = bonesTs.match(/BONE_PREFIX = '(\w+)'/)[1];
const body = bonesTs.match(/BONE_NAMES = \[([\s\S]*?)\] as const/)[1];
const appBones = [...body.matchAll(/'(\w+)'/g)].map((m) => prefix + m[1]);
const fingerBones = Object.values(JSON.parse(readFileSync(join(here, 'rig_fingers.json'), 'utf8')).bones).map((b) => b.name);

let failed = false;
for (const file of process.argv.slice(2)) {
  const buf = readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  let tris = 0;
  const skinned = [];
  const mats = new Set();
  const morphs = new Set();
  const boneNames = new Set();
  gltf.scene.traverse((o) => {
    if (o.isBone) boneNames.add(o.name);
    if (!o.isMesh) return;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m.name));
    if (o.morphTargetDictionary) Object.keys(o.morphTargetDictionary).forEach((k) => morphs.add(k));
    if (o.isSkinnedMesh) skinned.push(o);
  });
  const skelNames = new Set(skinned.flatMap((m) => m.skeleton.bones.map((b) => b.name)));
  const missingApp = appBones.filter((n) => !boneNames.has(n));
  const missingFingers = fingerBones.filter((n) => !boneNames.has(n));
  const extra = [...boneNames].filter((n) => !appBones.includes(n) && !fingerBones.includes(n));
  const hasSkin = skinned.length > 0;
  console.log(`\n${file}`);
  console.log(`  meshes: ${skinned.length} skinned, tris: ${tris}`);
  console.log(`  materials: ${[...mats].sort().join(', ')}`);
  console.log(`  morph targets: ${[...morphs].join(', ') || '-'}`);
  console.log(`  bones in file: ${boneNames.size} (app ${appBones.length - missingApp.length}/${appBones.length}, fingers ${fingerBones.length - missingFingers.length}/${fingerBones.length}), skeleton-bound: ${skelNames.size}`);
  if (missingApp.length) console.log(`  MISSING app bones: ${missingApp.join(', ')}`);
  if (missingFingers.length) console.log(`  missing finger bones: ${missingFingers.join(', ')}`);
  if (extra.length) console.log(`  extra bones: ${extra.join(', ')}`);
  if (!hasSkin || missingApp.length) failed = true;
}
process.exit(failed ? 1 : 0);
