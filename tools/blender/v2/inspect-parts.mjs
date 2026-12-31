import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f);
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  console.log('==', f);
  g.scene.traverse((o) => {
    if (o.isSkinnedMesh) console.log(o.name, o.material.name, Object.keys(o.geometry.attributes).join(','), 'morph', Object.keys(o.morphTargetDictionary ?? {}).join(','), 'bones', o.skeleton.bones.length, 'ud', JSON.stringify(o.userData), 'parent', o.parent?.name, JSON.stringify(o.parent?.userData));
    else if (o.isMesh) console.log('NONSKIN', o.name);
  });
}
