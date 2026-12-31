/**
 * cozy-lighting.js — soft "clay toy" preview lighting for three.js scenes.
 * Reproduces the Character Builder viewport look WITHOUT postprocessing:
 * soft room environment, AgX tone mapping, three-point rig (key with soft shadows, fill, subtle rim),
 * baked-style contact shadow under the feet (fake AO), neutral grey backdrop.
 *
 * Usage:
 *   import * as THREE from 'three';
 *   import { setupCozyLighting } from './cozy-lighting.js';
 *   const cozy = setupCozyLighting(scene, renderer, THREE);   // call once
 *   // ... later: cozy.dispose();
 *
 * opts (all optional): background (css colour | null to keep yours), floor (bool, default true),
 *   floorColor, shadows (bool, default true), shadowMapSize, envIntensity, exposure,
 *   keyIntensity, keyPosition [x,y,z], radius (stage radius in metres, default 1.6).
 * Returns { key, fill, rim, floor, contactShadow, setEnvIntensity(n), dispose() }.
 */
export function setupCozyLighting(scene, renderer, THREE, opts = {}) {
  const o = {
    background: '#c8c8cb', floor: true, floorColor: '#d3d3d6', shadows: true, shadowMapSize: 2048,
    envIntensity: 0.5, exposure: 1, keyIntensity: 2.2, keyPosition: [2.2, 3.4, 2.4], radius: 1.6,
    ...opts,
  };
  const created = [];
  const track = (x) => { created.push(x); return x; };

  // Renderer: AgX + sRGB + soft shadows.
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = o.exposure;
  if (o.shadows) {
    renderer.shadowMap.enabled = true;
    // Newer three: PCFShadowMap is already soft (PCFSoftShadowMap was removed).
    renderer.shadowMap.type = THREE.PCFSoftShadowMap ?? THREE.PCFShadowMap;
  }

  if (o.background != null) scene.background = new THREE.Color(o.background);

  // Soft environment: a tiny emissive "room" prefiltered with PMREM (similar to three's RoomEnvironment).
  const room = new THREE.Scene();
  const shell = track(new THREE.Mesh(
    new THREE.BoxGeometry(6, 4, 6),
    new THREE.MeshBasicMaterial({ color: 0x8a8a8e, side: THREE.BackSide }),
  ));
  shell.position.y = 2;
  room.add(shell);
  const panel = (w, h, x, y, z, rx, ry, intensity) => {
    const m = track(new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity), side: THREE.DoubleSide }),
    ));
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    room.add(m);
  };
  panel(3, 3, 0, 3.95, 0, Math.PI / 2, 0, 6);        // big overhead softbox
  panel(1.6, 2.2, -2.9, 2, 0.5, 0, Math.PI / 2, 3);  // window-ish side light
  panel(1.6, 2.2, 2.9, 2, -0.5, 0, -Math.PI / 2, 1.5);
  panel(3, 1.5, 0, 1, 2.9, 0, Math.PI, 1.2);         // warm-ish front bounce
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(room, 0.04);
  pmrem.dispose();
  scene.environment = envRT.texture;
  scene.environmentIntensity = o.envIntensity;

  // Three-point rig: warm key with soft shadows, cool low front fill, subtle rim from behind.
  const key = new THREE.DirectionalLight(0xfff4e6, o.keyIntensity);
  key.position.set(...o.keyPosition);
  key.castShadow = o.shadows;
  const e = o.radius;
  key.shadow.mapSize.set(o.shadowMapSize, o.shadowMapSize);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 0.5, far: 10 });
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe6ff, 0.25);
  fill.position.set(-2.4, 1.2, 2.0);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1e0, 0.45);
  rim.position.set(-1.4, 2.6, -3.0);
  scene.add(rim);

  // Floor disc + radial contact shadow (cheap stand-in for ambient occlusion at the feet).
  let floor = null;
  let contactShadow = null;
  if (o.floor) {
    floor = track(new THREE.Mesh(
      new THREE.CircleGeometry(o.radius, 64),
      new THREE.MeshStandardMaterial({ color: o.floorColor, roughness: 1, metalness: 0 }),
    ));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.001;
    floor.receiveShadow = true;
    scene.add(floor);

    const size = 256;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(40,30,25,0.55)');
    grad.addColorStop(0.5, 'rgba(40,30,25,0.22)');
    grad.addColorStop(1, 'rgba(40,30,25,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = track(new THREE.CanvasTexture(cv));
    tex.colorSpace = THREE.SRGBColorSpace;
    contactShadow = track(new THREE.Mesh(
      new THREE.PlaneGeometry(0.9, 0.9),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }),
    ));
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.002;
    scene.add(contactShadow);
  }

  return {
    key, fill, rim, floor, contactShadow,
    setEnvIntensity(n) { scene.environmentIntensity = n; },
    /** Make every mesh under `root` cast and receive shadows. */
    enableShadows(root) {
      root.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    },
    dispose() {
      scene.remove(key, fill, rim);
      if (floor) scene.remove(floor);
      if (contactShadow) scene.remove(contactShadow);
      if (scene.environment === envRT.texture) scene.environment = null;
      envRT.dispose();
      for (const x of created) {
        x.geometry?.dispose();
        x.material?.map?.dispose?.();
        x.material?.dispose?.();
        x.dispose?.();
      }
    },
  };
}

export default setupCozyLighting;
