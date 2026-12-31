// Sample the app's animation presets (src/anim) on the default rig and write tools/blender/v2/poses.json:
// per clip, several times, every bone's LOCAL quaternion [x,y,z,w] (rest rotation is identity, frames are
// world-aligned three space) plus the Hips local position. Used by check_penetration.py / build.py posing.
//   node tools/blender/v2/dump-poses.mjs [samplesPerClip=6]
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = join(here, 'poses.json');
const per = Number(process.argv[2] ?? 6);

const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const THREE = await server.ssrLoadModule('three');
  const { buildSkeleton, BONE_NAMES } = await server.ssrLoadModule('/src/rig/index.ts');
  const { createDefaultConfig } = await server.ssrLoadModule('/src/config/defaults.ts');
  const { buildClips, ANIM_IDS } = await server.ssrLoadModule('/src/anim/index.ts');
  const rig = buildSkeleton(createDefaultConfig().proportions);
  const clips = buildClips(rig, ANIM_IDS);
  const r5 = (n) => Math.round(n * 1e5) / 1e5;
  const poses = {};
  for (const clip of clips) {
    const mixer = new THREE.AnimationMixer(rig.root);
    const action = mixer.clipAction(clip);
    action.play();
    const frames = [];
    for (let i = 0; i < per; i++) {
      const t = (clip.duration * i) / per;
      mixer.setTime(t);
      const bones = {};
      for (const id of BONE_NAMES) {
        const b = rig.bones[id];
        bones[id] = { q: [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w].map(r5) };
        if (id === 'Hips') bones[id].p = [b.position.x, b.position.y, b.position.z].map(r5);
      }
      frames.push({ t: r5(t), bones });
    }
    action.stop();
    mixer.uncacheRoot(rig.root);
    poses[clip.name] = frames;
  }
  writeFileSync(out, JSON.stringify({ space: 'three local (rest rotation identity)', poses }, null, 1) + '\n');
  console.log(`wrote ${out}: ${Object.entries(poses).map(([k, v]) => `${k}×${v.length}`).join(' ')}`);
} finally {
  await server.close();
}
