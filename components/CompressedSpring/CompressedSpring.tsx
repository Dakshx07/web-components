'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  createFlowerPetalGeometry,
  createPistilGeometry,
} from './flowerGeometry';
import { STUDIO_BG_HEX } from './palette';
import {
  BRICK_BOUNDS,
  buildFlowerSpecs,
  CompressedSpringSimulation,
  initRapier,
} from './simulation';
import type { CompressedSpringProps } from './types';

export function CompressedSpring({
  flowerCount = 215,
  autoPlay = true,
  loop = true,
  cycleDuration = 11.5,
  interactive = true,
  showControls = false,
  backgroundColor = STUDIO_BG_HEX,
  className = '',
}: CompressedSpringProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isPlayingRef = useRef(autoPlay);
  const resetRequestedRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [phaseLabel, setPhaseLabel] = useState('Seed');
  const [ready, setReady] = useState(false);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      const next = !prev;
      isPlayingRef.current = next;
      return next;
    });
  }, []);

  const handleReplay = useCallback(() => {
    resetRequestedRef.current = true;
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let rafId = 0;
    let seedCounter = 42026;

    // 1. Scene & Studio Backdrop
    // Lift slightly above target hex so ACESFilmicToneMapping + OutputPass lands
    // cleanly on the reel's crisp bright off-white (#F5F3F6) instead of grey.
    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(backgroundColor);
    bgColor.multiplyScalar(1.62);
    scene.background = bgColor;

    // 2. Telephoto product camera (low FOV keeps brick edges crisp & straight)
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(28, width / height, 0.5, 60);

    const fitCamera = (w: number, h: number) => {
      const aspect = Math.max(0.4, w / Math.max(1, h));
      camera.aspect = aspect;
      const fovRad = THREE.MathUtils.degToRad(camera.fov);
      // Fit the vertical brick (~6.24 units tall) with comfortable studio margin (~84% fill)
      const neededHeight = BRICK_BOUNDS.halfH * 2 * 1.18;
      const neededWidth = BRICK_BOUNDS.halfW * 2 * 1.32;
      const distForHeight = neededHeight / (2 * Math.tan(fovRad * 0.5));
      const distForWidth =
        neededWidth / (2 * Math.tan(fovRad * 0.5) * aspect);
      camera.position.set(0, 0, Math.max(distForHeight, distForWidth) + BRICK_BOUNDS.halfD);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
    };
    fitCamera(width, height);

    // 3. Renderer (soft studio tone mapping, zero harsh plastic glare)
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // 4. Studio GI Environment & Softbox Lighting
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.24;

    // Warm-plum ground bounce mimics Redshift's rosy crevice inter-reflection
    const hemiLight = new THREE.HemisphereLight('#FFFFFF', '#C7A9C3', 0.56);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF9F3', 1.65);
    keyLight.position.set(-5.6, 5.8, 6.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -2.6;
    keyLight.shadow.camera.right = 2.6;
    keyLight.shadow.camera.top = 3.8;
    keyLight.shadow.camera.bottom = -3.8;
    keyLight.shadow.bias = -0.0002;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 3.5;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#EDE8FA', 0.28);
    fillLight.position.set(5.5, -2.5, 6.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight('#FFEFF4', 0.42);
    rimLight.position.set(0.5, 4.0, -7.0);
    scene.add(rimLight);

    // 5. Post-processing with GTAOPass (crevice ambient occlusion for Redshift feel)
    let composer: EffectComposer | null = null;
    let gtaoPass: GTAOPass | null = null;
    try {
      composer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      gtaoPass = new GTAOPass(scene, camera, width, height);
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.updateGtaoMaterial({
        radius: 0.42,
        distanceExponent: 1.6,
        thickness: 1.0,
        scale: 1.35,
        samples: 16,
        screenSpaceRadius: false,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        rings: 2,
        samples: 12,
      });
      gtaoPass.blendIntensity = 0.95;
      composer.addPass(gtaoPass);

      const outputPass = new OutputPass();
      composer.addPass(outputPass);
    } catch {
      composer = null;
      gtaoPass = null;
    }

    // 6. Procedural Geometries & Velvet Matte Material
    const geo4 = createFlowerPetalGeometry(4);
    const geo5 = createFlowerPetalGeometry(5);
    const geoPistil = createPistilGeometry();

    // Shared matte silicone / soft clay material with instanced vertex colors
    const petalMaterial = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      roughness: 0.82,
      metalness: 0.0,
      sheen: 0.35,
      sheenRoughness: 0.74,
      sheenColor: new THREE.Color('#FFF6FA'),
      clearcoat: 0.0,
    });

    const pistilMaterial = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      roughness: 0.76,
      metalness: 0.0,
      sheen: 0.28,
      sheenRoughness: 0.68,
      sheenColor: new THREE.Color('#FFF9F0'),
      clearcoat: 0.0,
    });

    // Allocate instanced meshes dynamically when simulation initializes
    let sim: CompressedSpringSimulation | null = null;
    let mesh4: THREE.InstancedMesh | null = null;
    let mesh5: THREE.InstancedMesh | null = null;
    let meshPistil: THREE.InstancedMesh | null = null;
    let map4: number[] = [];
    let map5: number[] = [];

    const tmpMatrix = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpColor = new THREE.Color();

    const teardownSimMeshes = () => {
      if (mesh4) {
        scene.remove(mesh4);
        mesh4.dispose();
        mesh4 = null;
      }
      if (mesh5) {
        scene.remove(mesh5);
        mesh5.dispose();
        mesh5 = null;
      }
      if (meshPistil) {
        scene.remove(meshPistil);
        meshPistil.dispose();
        meshPistil = null;
      }
      if (sim) {
        sim.dispose();
        sim = null;
      }
    };

    const buildSimulation = (seed: number) => {
      teardownSimMeshes();

      const specs = buildFlowerSpecs(flowerCount, seed);
      sim = new CompressedSpringSimulation(specs, cycleDuration);

      map4 = [];
      map5 = [];
      specs.forEach((spec, idx) => {
        if (spec.petals === 4) map4.push(idx);
        else map5.push(idx);
      });

      mesh4 = new THREE.InstancedMesh(geo4, petalMaterial, Math.max(1, map4.length));
      mesh4.castShadow = true;
      mesh4.receiveShadow = true;
      mesh4.frustumCulled = false;

      mesh5 = new THREE.InstancedMesh(geo5, petalMaterial, Math.max(1, map5.length));
      mesh5.castShadow = true;
      mesh5.receiveShadow = true;
      mesh5.frustumCulled = false;

      meshPistil = new THREE.InstancedMesh(
        geoPistil,
        pistilMaterial,
        Math.max(1, specs.length)
      );
      meshPistil.castShadow = true;
      meshPistil.receiveShadow = true;
      meshPistil.frustumCulled = false;

      map4.forEach((specIdx, instanceIdx) => {
        tmpColor.set(specs[specIdx].petalColor);
        mesh4!.setColorAt(instanceIdx, tmpColor);
      });
      if (mesh4.instanceColor) mesh4.instanceColor.needsUpdate = true;

      map5.forEach((specIdx, instanceIdx) => {
        tmpColor.set(specs[specIdx].petalColor);
        mesh5!.setColorAt(instanceIdx, tmpColor);
      });
      if (mesh5.instanceColor) mesh5.instanceColor.needsUpdate = true;

      specs.forEach((spec, instanceIdx) => {
        tmpColor.set(spec.centerColor);
        meshPistil!.setColorAt(instanceIdx, tmpColor);
      });
      if (meshPistil.instanceColor) meshPistil.instanceColor.needsUpdate = true;

      // Zero out initial matrices before first physics tick
      tmpScale.set(0, 0, 0);
      tmpMatrix.compose(tmpPos.set(0, 0, 0), tmpQuat.identity(), tmpScale);
      for (let i = 0; i < map4.length; i++) mesh4.setMatrixAt(i, tmpMatrix);
      for (let i = 0; i < map5.length; i++) mesh5.setMatrixAt(i, tmpMatrix);
      for (let i = 0; i < specs.length; i++) meshPistil.setMatrixAt(i, tmpMatrix);
      mesh4.instanceMatrix.needsUpdate = true;
      mesh5.instanceMatrix.needsUpdate = true;
      meshPistil.instanceMatrix.needsUpdate = true;

      scene.add(mesh4, mesh5, meshPistil);
    };

    const syncMeshes = () => {
      if (!sim || !mesh4 || !mesh5 || !meshPistil) return;
      const states = sim.states;

      for (let i = 0; i < map4.length; i++) {
        const st = states[map4[i]];
        const s = st.spawned ? st.scale * st.spec.radius : 0;
        tmpPos.set(st.position.x, st.position.y, st.position.z);
        tmpQuat.set(
          st.quaternion.x,
          st.quaternion.y,
          st.quaternion.z,
          st.quaternion.w
        );
        tmpScale.set(s, s, s);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        mesh4.setMatrixAt(i, tmpMatrix);
      }

      for (let i = 0; i < map5.length; i++) {
        const st = states[map5[i]];
        const s = st.spawned ? st.scale * st.spec.radius : 0;
        tmpPos.set(st.position.x, st.position.y, st.position.z);
        tmpQuat.set(
          st.quaternion.x,
          st.quaternion.y,
          st.quaternion.z,
          st.quaternion.w
        );
        tmpScale.set(s, s, s);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        mesh5.setMatrixAt(i, tmpMatrix);
      }

      for (let i = 0; i < states.length; i++) {
        const st = states[i];
        const s = st.spawned ? st.scale * st.spec.radius : 0;
        tmpPos.set(st.position.x, st.position.y, st.position.z);
        tmpQuat.set(
          st.quaternion.x,
          st.quaternion.y,
          st.quaternion.z,
          st.quaternion.w
        );
        tmpScale.set(s, s, s);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        meshPistil.setMatrixAt(i, tmpMatrix);
      }

      mesh4.instanceMatrix.needsUpdate = true;
      mesh5.instanceMatrix.needsUpdate = true;
      meshPistil.instanceMatrix.needsUpdate = true;
    };

    // 7. Pointer Interaction (gentle radial repulsion on z=0 plane)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const zPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hitPoint = new THREE.Vector3();

    const onPointerMove = (e: PointerEvent) => {
      if (!interactive || !sim) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(zPlane, hitPoint)) {
        sim.setPointer(true, hitPoint.x, hitPoint.y);
      }
    };

    const onPointerLeave = () => {
      if (sim) sim.setPointer(false, 0, 0);
    };

    if (interactive) {
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    }

    // 8. Responsive ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        fitCamera(w, h);
        renderer.setSize(w, h);
        if (composer) {
          composer.setSize(w, h);
        }
        if (gtaoPass) {
          gtaoPass.setSize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    // 9. Async Rapier init & main render loop
    let lastTime = performance.now();
    let lastLabel = '';

    const updatePhaseLabel = (elapsed: number) => {
      let next = 'Seed';
      if (elapsed >= cycleDuration - 1.45) next = 'Reset';
      else if (elapsed >= 8.2) next = 'Packed';
      else if (elapsed >= 5.5) next = 'Compress';
      else if (elapsed >= 2.2) next = 'Expand';
      else if (elapsed >= 0.6) next = 'Pop';
      if (next !== lastLabel) {
        lastLabel = next;
        setPhaseLabel(next);
      }
    };

    const renderFrame = () => {
      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    const tick = (now: number) => {
      if (cancelled) return;
      rafId = requestAnimationFrame(tick);

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (resetRequestedRef.current) {
        resetRequestedRef.current = false;
        seedCounter += 1;
        buildSimulation(seedCounter);
        if (sim) {
          sim.step(0.016);
          syncMeshes();
          updatePhaseLabel(0);
        }
      } else if (sim && isPlayingRef.current) {
        sim.step(dt);
        syncMeshes();
        const elapsed = sim.getElapsed();
        updatePhaseLabel(elapsed);
        if (loop && elapsed >= cycleDuration) {
          seedCounter += 1;
          buildSimulation(seedCounter);
        }
      }

      renderFrame();
    };

    initRapier().then(() => {
      if (cancelled) return;
      buildSimulation(seedCounter);
      // Warm up frame 0 so the starter lime-green 4-petal flower appears immediately
      if (sim) {
        sim.step(0.016);
        syncMeshes();
      }
      renderFrame();
      setReady(true);
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      if (interactive) {
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      }
      teardownSimMeshes();
      geo4.dispose();
      geo5.dispose();
      geoPistil.dispose();
      petalMaterial.dispose();
      pistilMaterial.dispose();
      envTarget.dispose();
      roomEnv.dispose();
      pmremGenerator.dispose();
      if (composer) {
        composer.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [flowerCount, loop, cycleDuration, interactive, backgroundColor]);

  return (
    <div
      className={`relative h-full w-full overflow-hidden select-none ${className}`}
      style={{ backgroundColor }}
    >
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label="Compressed Spring 3D flower packing animation"
      />

      {showControls && (
        <div className="pointer-events-auto absolute right-4 bottom-4 flex items-center gap-1.5 rounded-full border border-black/8 bg-white/75 px-2.5 py-1.5 text-[11px] font-medium tracking-tight text-neutral-700 shadow-xs backdrop-blur-md">
          <span className="inline-flex items-center gap-1.5 pr-1.5 font-mono text-[10px] tracking-wider text-neutral-500 uppercase">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                ready && isPlaying ? 'bg-[#A6C95E]' : 'bg-neutral-400'
              }`}
            />
            {ready ? phaseLabel : 'Loading'}
          </span>
          <span className="h-3 w-px bg-black/10" aria-hidden="true" />
          <button
            type="button"
            onClick={handleTogglePlay}
            className="rounded-full px-2 py-0.5 text-neutral-800 transition hover:bg-black/6 active:scale-95"
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            onClick={handleReplay}
            className="rounded-full px-2 py-0.5 text-neutral-800 transition hover:bg-black/6 active:scale-95"
          >
            Replay
          </button>
        </div>
      )}
    </div>
  );
}
