import { registerPreset } from '../registry';
import { rigidBind } from '../rigidBind';
import { cylinder, sphere } from '../geometry';
import { skinMaterial } from './common';

/** Placeholder torso: pelvis (Hips), chest (Spine1), neck joint (Neck). */
registerPreset({
  id: 'basic',
  label: 'Basic',
  slot: 'torso',
  source: 'procedural',
  build(ctx, params) {
    const { dims: d, skeleton, boneIndex } = ctx.rig;
    const mat = skinMaterial(ctx, params);
    const seg = d.torsoHeight / 4;
    const depthScale = d.torsoDepth / d.torsoWidth;

    const pelvis = cylinder(d.torsoWidth * 0.48, d.torsoWidth * 0.44, seg * 1.6, 8);
    pelvis.scale(1, 1, depthScale);

    // Spine1 sits 2 segments above hips; chest spans Spine → Neck.
    const chest = cylinder(d.torsoWidth * 0.42, d.torsoWidth * 0.5, seg * 3.2, 8);
    chest.scale(1, 1, depthScale);
    chest.translate(0, seg * 0.4, 0);

    const neck = sphere(d.limbRadius * 1.3, 6, 4);
    neck.translate(0, d.neckLength * 0.5, 0);

    return [
      rigidBind(pelvis, boneIndex.Hips, skeleton, mat, 'torso_pelvis'),
      rigidBind(chest, boneIndex.Spine1, skeleton, mat, 'torso_chest'),
      rigidBind(neck, boneIndex.Neck, skeleton, mat, 'torso_neck'),
    ];
  },
});
