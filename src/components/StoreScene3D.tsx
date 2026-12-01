import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HEAT_META, formatIndex } from '../domain/efficiency';
import type {
  CameraPreset,
  Cell,
  EfficiencyReport,
  HeatLevel,
  Shelf,
  Sku,
} from '../types/store';

interface StoreScene3DProps {
  shelves: Shelf[];
  cells: Cell[];
  skus: Sku[];
  report: EfficiencyReport;
  selectedSkuCode: string | null;
  selectedCategory: string | null;
  heatFilter: HeatLevel | 'all';
  cameraPreset: CameraPreset;
  cameraPresetSeq: number;
  focusShelfId: string | null;
  focusSeq: number;
  editMode: boolean;
  selectedCellIds: Set<string>;
  storeName: string;
  onSelectBin: (cell: Cell) => void;
  onClearSelection: () => void;
  onWebGLFallback?: () => void;
}

interface BinMeshEntry {
  cell: Cell;
  shelf: Shelf;
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  labelMesh: THREE.Mesh;
  labelMat: THREE.MeshBasicMaterial;
  outlineMesh: THREE.LineSegments;
  outlineMat: THREE.LineBasicMaterial;
  baseLocalZ: number;
  targetLocalZ: number;
}

// Module-scope reusable vectors (zero GC in render loop)
const _pointer = new THREE.Vector2();
const _targetCamPos = new THREE.Vector3();
const _targetControlsPos = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createFloorTileTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#EBF0F5';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle terrazzo speckles
  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
  for (let i = 0; i < 180; i++) {
    const x = ((i * 97) % 512);
    const y = ((i * 193) % 512);
    ctx.fillRect(x, y, 2, 2);
  }

  // Clean tile seams (4x4 per repeat)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    const p = i * 128;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createHeaderSignTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 512, 96);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 14, 96);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 32px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(title.slice(0, 18), 32, 38);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 20px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(subtitle.slice(0, 26), 32, 72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createWallBrandBannerTexture(
  storeName: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1024, 160);

  ctx.fillStyle = '#1D4ED8';
  ctx.fillRect(0, 152, 1024, 8);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 48px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(storeName.slice(0, 22), 512, 66);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 24px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('店中店 3D 陈列品效热力沙盘', 512, 118);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBinLabelTexture(
  name: string,
  indexText: string,
  heat: HeatLevel,
  isSelected: boolean,
  isDimmed: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 168;
  const ctx = canvas.getContext('2d')!;

  const meta = HEAT_META[heat];

  // Crisp bright card background on bin front
  ctx.fillStyle = isSelected ? '#EFF6FF' : isDimmed ? '#F8FAFC' : '#FFFFFF';
  ctx.fillRect(0, 0, 256, 168);

  // Top semantic color header bar
  ctx.fillStyle = isSelected ? '#1D4ED8' : isDimmed ? '#CBD5E1' : meta.hex;
  ctx.fillRect(0, 0, 256, 26);

  // Border
  ctx.strokeStyle = isSelected ? '#1D4ED8' : isDimmed ? '#E2E8F0' : '#CBD5E1';
  ctx.lineWidth = isSelected ? 10 : 4;
  ctx.strokeRect(2, 2, 252, 164);

  // Product Name (2 lines max, clean truncation)
  ctx.fillStyle = isDimmed ? '#94A3B8' : '#0F172A';
  ctx.font = '600 32px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cleanName = name || '空缸';
  const displayTitle = cleanName.length > 6 ? `${cleanName.slice(0, 6)}…` : cleanName;
  ctx.fillText(displayTitle, 128, 72);

  // Efficiency index + short status
  ctx.fillStyle = isDimmed ? '#94A3B8' : meta.hex;
  ctx.font = '700 34px "JetBrains Mono", monospace';
  ctx.fillText(indexText, 128, 126);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function getCameraPresetTarget(
  preset: CameraPreset,
  shelves: Shelf[]
): { pos: [number, number, number]; target: [number, number, number] } {
  // Compute store bounding center
  let minX = -3,
    maxX = 3,
    minZ = -3,
    maxZ = 2;
  if (shelves.length > 0) {
    minX = Math.min(...shelves.map((s) => s.posX - (s.cols * s.binWidth) / 2));
    maxX = Math.max(...shelves.map((s) => s.posX + (s.cols * s.binWidth) / 2));
    minZ = Math.min(...shelves.map((s) => s.posZ - 1));
    maxZ = Math.max(...shelves.map((s) => s.posZ + 1));
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  switch (preset) {
    case 'aisle':
      return {
        pos: [cx - 4.4, 2.5, cz + 4.8],
        target: [cx + 0.5, 1.0, cz - 1.2],
      };
    case 'wall': {
      const wallShelves = shelves.filter((s) => s.type === 'wall');
      const wx =
        wallShelves.length > 0
          ? wallShelves.reduce((acc, s) => acc + s.posX, 0) / wallShelves.length
          : cx;
      const wz = wallShelves[0]?.posZ ?? -3.0;
      return {
        pos: [wx, 2.25, wz + 5.6],
        target: [wx, 1.15, wz],
      };
    }
    case 'island': {
      const islandShelves = shelves.filter((s) => s.type === 'island' || s.type === 'endcap');
      const ix =
        islandShelves.length > 0
          ? islandShelves.reduce((acc, s) => acc + s.posX, 0) / islandShelves.length
          : cx;
      const iz = islandShelves[0]?.posZ ?? 0.5;
      return {
        pos: [ix + 3.8, 3.2, iz + 4.4],
        target: [ix, 0.85, iz],
      };
    }
    case 'overview':
    default:
      return {
        pos: [cx + 4.2, 6.2, cz + 7.6],
        target: [cx, 0.85, cz - 0.5],
      };
  }
}

export const StoreScene3D: React.FC<StoreScene3DProps> = ({
  shelves,
  cells,
  skus,
  report,
  selectedSkuCode,
  selectedCategory,
  heatFilter,
  cameraPreset,
  cameraPresetSeq,
  focusShelfId,
  focusSeq,
  editMode,
  selectedCellIds,
  storeName,
  onSelectBin,
  onClearSelection,
  onWebGLFallback,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Refs to keep latest callbacks & state accessible inside stable WebGL event handlers
  const callbacksRef = useRef({ onSelectBin, onClearSelection, onWebGLFallback });
  callbacksRef.current = { onSelectBin, onClearSelection, onWebGLFallback };

  // Core Three.js objects kept across prop updates
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    storeGroup: THREE.Group;
    bannerGroup: THREE.Group;
    binEntries: BinMeshEntry[];
    clickableMeshes: THREE.Object3D[];
    labelTextureCache: Map<string, THREE.CanvasTexture>;
    isSoftwareGl: boolean;
    maxAnisotropy: number;
    cameraTransitionActive: boolean;
    requestRender: () => void;
    disposeStoreGeometry: () => void;
  } | null>(null);

  // 1. Mount WebGL Renderer, Studio Lighting, Floor & Controls ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setContextLost(true);
      callbacksRef.current.onWebGLFallback?.();
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 520;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#EEF1F5');
    scene.fog = new THREE.Fog('#EEF1F5', 16, 36);

    // Mandatory studio environment map for metallic & acrylic specular realism
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // Camera & Mobile-friendly OrbitControls
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);
    camera.position.set(4.2, 6.2, 7.6);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.screenSpacePanning = false;
    controls.minDistance = 2.6;
    controls.maxDistance = 22;
    controls.minPolarAngle = 0.14;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.target.set(0, 0.85, -1.0);
    controls.update();

    // Balanced 3-Point Bright Retail Studio Lighting (Warm Key + Cool Hemisphere + Rim)
    const hemiLight = new THREE.HemisphereLight('#F4F8FF', '#CBD5E1', 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF8EE', 1.55);
    keyLight.position.set(7.5, 12.5, 8.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -9;
    keyLight.shadow.camera.right = 9;
    keyLight.shadow.camera.top = 9;
    keyLight.shadow.camera.bottom = -9;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#DBEAFE', 0.55);
    rimLight.position.set(-8, 6, -7);
    scene.add(rimLight);

    // Architectural Showroom Floor
    const floorTex = createFloorTileTexture(maxAnisotropy);
    const floorGeo = new THREE.PlaneGeometry(44, 44);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.72,
      metalness: 0.04,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // Shop-in-shop Zone Mat & Perimeter Trim (elevated +0.015 to avoid coplanar Z-fighting)
    const zoneMatGeo = new THREE.PlaneGeometry(10.8, 7.8);
    const zoneMatMat = new THREE.MeshStandardMaterial({
      color: '#F8FAFC',
      roughness: 0.82,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const zoneMatMesh = new THREE.Mesh(zoneMatGeo, zoneMatMat);
    zoneMatMesh.rotation.x = -Math.PI / 2;
    zoneMatMesh.position.set(0.1, 0.014, -1.0);
    zoneMatMesh.receiveShadow = true;
    scene.add(zoneMatMesh);

    // Subtle zone border frame on floor
    const borderGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(10.8, 0.02, 7.8));
    const borderMat = new THREE.LineBasicMaterial({ color: '#94A3B8' });
    const borderLine = new THREE.LineSegments(borderGeo, borderMat);
    borderLine.position.set(0.1, 0.02, -1.0);
    scene.add(borderLine);

    // Rear Architectural Feature Wall behind Wall Racks
    const rearWallGroup = new THREE.Group();
    const rearWallGeo = new THREE.BoxGeometry(10.8, 3.05, 0.16);
    const rearWallMat = new THREE.MeshStandardMaterial({
      color: '#F1F5F9',
      roughness: 0.88,
      metalness: 0.02,
    });
    const rearWall = new THREE.Mesh(rearWallGeo, rearWallMat);
    rearWall.position.set(0.1, 1.525, -3.65);
    rearWall.receiveShadow = true;
    rearWallGroup.add(rearWall);

    // Subtle wall baseboard
    const baseBoard = new THREE.Mesh(
      new THREE.BoxGeometry(10.84, 0.14, 0.2),
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 })
    );
    baseBoard.position.set(0.1, 0.07, -3.64);
    rearWallGroup.add(baseBoard);
    scene.add(rearWallGroup);

    const bannerGroup = new THREE.Group();
    scene.add(bannerGroup);

    const storeGroup = new THREE.Group();
    scene.add(storeGroup);

    const labelTextureCache = new Map<string, THREE.CanvasTexture>();
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

    // On-demand coalesced rendering loop with software-WebGL afterDraw pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 70);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 70);
      }
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.08);
        lastTime = now;

        let needsMoreFrames = false;

        // Smooth camera preset damping
        const eng = engineRef.current;
        if (eng && eng.cameraTransitionActive) {
          const lambda = 7.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, lambda, dt);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetControlsPos.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetControlsPos.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetControlsPos.z, lambda, dt);

          if (
            camera.position.distanceTo(_targetCamPos) < 0.03 &&
            controls.target.distanceTo(_targetControlsPos) < 0.03
          ) {
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetControlsPos);
            eng.cameraTransitionActive = false;
          } else {
            needsMoreFrames = true;
          }
        }

        // Smooth bin pop-out damping on selection
        if (eng) {
          for (const entry of eng.binEntries) {
            const diff = Math.abs(entry.group.position.z - entry.targetLocalZ);
            if (diff > 0.002) {
              entry.group.position.z = THREE.MathUtils.damp(
                entry.group.position.z,
                entry.targetLocalZ,
                12,
                dt
              );
              needsMoreFrames = true;
            } else if (diff > 0) {
              entry.group.position.z = entry.targetLocalZ;
            }
          }
        }

        const controlsChanged = controls.update();
        if (controlsChanged && !isSoftwareGl) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsMoreFrames)) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    };

    const disposeStoreGeometry = () => {
      storeGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });
      storeGroup.clear();
    };

    engineRef.current = {
      renderer,
      scene,
      camera,
      controls,
      storeGroup,
      bannerGroup,
      binEntries: [],
      clickableMeshes: [],
      labelTextureCache,
      isSoftwareGl,
      maxAnisotropy,
      cameraTransitionActive: false,
      requestRender,
      disposeStoreGeometry,
    };

    // Cancel scripted camera fly when user starts manually orbiting/panning
    const onControlStart = () => {
      if (engineRef.current) {
        engineRef.current.cameraTransitionActive = false;
      }
    };
    const onControlChange = () => requestRender();
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    // Pointer tap discrimination (drag > 9px = orbit, tap <= 9px = select bin)
    let downX = 0;
    let downY = 0;
    let pointerActive = false;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      downX = e.clientX;
      downY = e.clientY;
      pointerActive = true;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerActive) return;
      pointerActive = false;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 9) return;

      const eng = engineRef.current;
      if (!eng) return;

      const rect = renderer.domElement.getBoundingClientRect();
      _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(_pointer, camera);
      const hits = raycaster.intersectObjects(eng.clickableMeshes, false);
      if (hits.length > 0) {
        const hitCell = hits[0].object.userData?.cell as Cell | undefined;
        if (hitCell) {
          callbacksRef.current.onSelectBin(hitCell);
          return;
        }
      }
      callbacksRef.current.onClearSelection();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // WebGL context loss safety
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
      callbacksRef.current.onWebGLFallback?.();
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // ResizeObserver for crisp responsive viewport (mobile rotate + desktop resize)
    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      disposeStoreGeometry();
      bannerGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (obj.material instanceof THREE.Material) obj.material.dispose();
        }
      });
      labelTextureCache.forEach((tex) => tex.dispose());
      labelTextureCache.clear();
      floorTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      zoneMatGeo.dispose();
      zoneMatMat.dispose();
      borderGeo.dispose();
      borderMat.dispose();
      envTex.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, []);

  // 2. Update Rear Brand Banner when storeName changes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.bannerGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mat = obj.material as THREE.MeshStandardMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    });
    eng.bannerGroup.clear();

    const tex = createWallBrandBannerTexture(storeName || '店中店陈列沙盘', eng.maxAnisotropy);
    const signBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 0.56),
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.45,
        metalness: 0.05,
      })
    );
    signBoard.position.set(0.1, 2.66, -3.55);
    eng.bannerGroup.add(signBoard);
    eng.requestRender();
  }, [storeName]);

  // 3. Rebuild Composite 3D Shelves & Bins whenever shelves or cells structure changes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    eng.disposeStoreGeometry();
    eng.binEntries = [];
    eng.clickableMeshes = [];

    const cellsByShelf = new Map<string, Cell[]>();
    for (const c of cells) {
      const arr = cellsByShelf.get(c.shelfId) ?? [];
      arr.push(c);
      cellsByShelf.set(c.shelfId, arr);
    }

    const gap = 0.04;
    const kickHeight = 0.24;
    const deckThickness = 0.032;
    const tierStepExtra = 0.06;

    for (const shelf of shelves) {
      const shelfGroup = new THREE.Group();
      shelfGroup.position.set(shelf.posX, shelf.posY, shelf.posZ);
      shelfGroup.rotation.y = shelf.rotationY;

      const totalW = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap + 0.14;
      const totalH = kickHeight + shelf.rows * (shelf.binHeight + tierStepExtra) + 0.26;
      const depth = shelf.binDepth + 0.1;

      // Part 1: Matte Charcoal Kickplate Plinth (grounded flush at y = 0)
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(totalW, kickHeight, depth),
        new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.72, metalness: 0.12 })
      );
      plinth.position.set(0, kickHeight / 2, 0);
      plinth.castShadow = !eng.isSoftwareGl;
      plinth.receiveShadow = true;
      shelfGroup.add(plinth);

      // Part 2: Brushed Aluminum Side Uprights
      const uprightGeo = new THREE.BoxGeometry(0.055, totalH, depth * 0.92);
      const uprightMat = new THREE.MeshStandardMaterial({
        color: '#94A3B8',
        metalness: 0.78,
        roughness: 0.28,
      });
      const leftUpright = new THREE.Mesh(uprightGeo, uprightMat);
      leftUpright.position.set(-totalW / 2 + 0.028, totalH / 2, -0.02);
      leftUpright.castShadow = !eng.isSoftwareGl;
      shelfGroup.add(leftUpright);

      const rightUpright = new THREE.Mesh(uprightGeo.clone(), uprightMat.clone());
      rightUpright.position.set(totalW / 2 - 0.028, totalH / 2, -0.02);
      rightUpright.castShadow = !eng.isSoftwareGl;
      shelfGroup.add(rightUpright);

      // Part 3: Clean Warm-White Backboard
      const backBoard = new THREE.Mesh(
        new THREE.BoxGeometry(totalW - 0.06, totalH - 0.06, 0.035),
        new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.85, metalness: 0.02 })
      );
      backBoard.position.set(0, totalH / 2, -depth / 2 + 0.02);
      backBoard.receiveShadow = true;
      shelfGroup.add(backBoard);

      // Part 4: Melamine Shelf Decks + Metallic Front Price Rails
      for (let r = 0; r < shelf.rows; r++) {
        const deckY = kickHeight + r * (shelf.binHeight + tierStepExtra);
        const deck = new THREE.Mesh(
          new THREE.BoxGeometry(totalW - 0.08, deckThickness, depth - 0.04),
          new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.58, metalness: 0.04 })
        );
        deck.position.set(0, deckY - deckThickness / 2, 0.01);
        deck.receiveShadow = true;
        shelfGroup.add(deck);

        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(totalW - 0.08, 0.034, 0.016),
          new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.65, roughness: 0.3 })
        );
        rail.position.set(0, deckY - deckThickness / 2, depth / 2 - 0.008);
        shelfGroup.add(rail);
      }

      // Part 5: Top Cornice Cap + Overhead Category Fascia Sign
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(totalW + 0.02, 0.05, depth + 0.02),
        new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.5, metalness: 0.25 })
      );
      cap.position.set(0, totalH - 0.025, 0);
      shelfGroup.add(cap);

      const accentColor =
        shelf.type === 'wall' ? '#1D4ED8' : shelf.type === 'endcap' ? '#059669' : '#0EA5E9';
      const typeText =
        shelf.type === 'wall'
          ? `靠墙架 · ${shelf.rows}层×${shelf.cols}列`
          : shelf.type === 'endcap'
          ? `端头架 · ${shelf.rows}层×${shelf.cols}列`
          : `中岛柜 · ${shelf.rows}层×${shelf.cols}列`;
      const signTex = createHeaderSignTexture(shelf.name, typeText, accentColor, eng.maxAnisotropy);
      const headerBox = new THREE.Mesh(
        new THREE.BoxGeometry(totalW - 0.02, 0.26, 0.05),
        [
          new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          new THREE.MeshBasicMaterial({ map: signTex }),
          new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
        ]
      );
      headerBox.position.set(0, totalH + 0.13, depth / 2 - 0.03);
      shelfGroup.add(headerBox);

      // Part 6 & 7: Individual Clickable Acrylic Snack Bin Modules
      const shelfCells = cellsByShelf.get(shelf.shelfId) ?? [];
      const innerGridW = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap;

      for (const cell of shelfCells) {
        const tierIndexFromBottom = shelf.rows - 1 - cell.row;
        const localX = -innerGridW / 2 + shelf.binWidth / 2 + cell.col * (shelf.binWidth + gap);
        const localY =
          kickHeight + tierIndexFromBottom * (shelf.binHeight + tierStepExtra) + shelf.binHeight / 2;
        const baseLocalZ = 0.05;

        const binGroup = new THREE.Group();
        binGroup.position.set(localX, localY, baseLocalZ);

        // Acrylic outer bin tray shell (slightly wider bottom rim)
        const trayMesh = new THREE.Mesh(
          new THREE.BoxGeometry(shelf.binWidth - 0.02, shelf.binHeight - 0.03, shelf.binDepth - 0.06),
          new THREE.MeshStandardMaterial({
            color: '#FFFFFF',
            transparent: true,
            opacity: 0.22,
            roughness: 0.18,
            metalness: 0.08,
            depthWrite: false,
          })
        );
        trayMesh.renderOrder = 2;
        binGroup.add(trayMesh);

        // Inner heat-colored merchandise volume block (raycast target on layer 1)
        const bodyMat = new THREE.MeshStandardMaterial({
          color: 0xcbd5e1,
          roughness: 0.42,
          metalness: 0.05,
          transparent: true,
          opacity: 0.94,
        });
        const bodyW = shelf.binWidth - 0.055;
        const bodyH = shelf.binHeight - 0.085;
        const bodyD = shelf.binDepth - 0.1;
        const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyD), bodyMat);
        bodyMesh.position.y = -0.015;
        bodyMesh.castShadow = !eng.isSoftwareGl;
        bodyMesh.receiveShadow = true;
        bodyMesh.layers.enable(1);
        bodyMesh.userData = { cell };
        binGroup.add(bodyMesh);

        // Crisp front price/efficiency label plate
        const labelMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.98,
        });
        const labelMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(bodyW * 0.92, bodyH * 0.72),
          labelMat
        );
        labelMesh.position.set(0, -0.015, bodyD / 2 + 0.006);
        labelMesh.layers.enable(1);
        labelMesh.userData = { cell };
        binGroup.add(labelMesh);

        // Cobalt selection outline frame (shown when selected or edit-picked)
        const outlineGeo = new THREE.EdgesGeometry(
          new THREE.BoxGeometry(shelf.binWidth - 0.01, shelf.binHeight - 0.02, shelf.binDepth - 0.04)
        );
        const outlineLineMat = new THREE.LineBasicMaterial({
          color: 0x1d4ed8,
          transparent: true,
          opacity: 0,
        });
        const outlineMesh = new THREE.LineSegments(outlineGeo, outlineLineMat);
        binGroup.add(outlineMesh);

        shelfGroup.add(binGroup);

        eng.clickableMeshes.push(bodyMesh, labelMesh);
        eng.binEntries.push({
          cell,
          shelf,
          group: binGroup,
          bodyMesh,
          bodyMat,
          labelMesh,
          labelMat,
          outlineMesh,
          outlineMat: outlineLineMat,
          baseLocalZ,
          targetLocalZ: baseLocalZ,
        });
      }

      eng.storeGroup.add(shelfGroup);
    }

    if (!eng.isSoftwareGl) {
      eng.renderer.compile(eng.scene, eng.camera);
    }
    eng.requestRender();
  }, [shelves, cells]);

  // 4. Update Bin Colors, Labels, Focus Dimming & Edit Selection (zero geometry rebuild!)
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    const skuInfoMap = new Map(skus.map((s) => [s.code, s]));

    for (const entry of eng.binEntries) {
      const code = entry.cell.skuCode;
      const metric = code ? report.skuMap[code] : undefined;
      const skuInfo = code ? skuInfoMap.get(code) : undefined;
      const heat: HeatLevel = metric?.heatLevel ?? 'gray';
      const heatColor = HEAT_META[heat].threeHex;

      const isEditSelected = editMode && selectedCellIds.has(entry.cell.cellId);
      const isSkuSelected = !editMode && Boolean(selectedSkuCode && code === selectedSkuCode);
      const isCategoryMatch =
        !selectedCategory || (metric?.category ?? skuInfo?.category) === selectedCategory;
      const isHeatMatch = heatFilter === 'all' || (code !== null && heat === heatFilter);

      let isDimmed = false;
      if (editMode) {
        isDimmed = selectedCellIds.size > 0 && !isEditSelected;
      } else if (selectedSkuCode) {
        isDimmed = !isSkuSelected;
      } else if (!isCategoryMatch || !isHeatMatch) {
        isDimmed = true;
      }

      const isHighlighted = isEditSelected || isSkuSelected;

      entry.bodyMat.color.setHex(isEditSelected ? 0x2563eb : heatColor);
      entry.bodyMat.opacity = isDimmed ? 0.2 : code ? 0.94 : 0.42;
      entry.bodyMat.emissive.setHex(isHighlighted ? 0x1d4ed8 : 0x000000);
      entry.bodyMat.emissiveIntensity = isHighlighted ? 0.22 : 0;

      entry.outlineMat.opacity = isHighlighted ? 1 : 0;
      entry.targetLocalZ = isHighlighted ? entry.baseLocalZ + 0.08 : entry.baseLocalZ;

      const displayName = code ? (metric?.name ?? skuInfo?.name ?? code) : '空缸';
      const indexText = code ? formatIndex(metric?.index ?? null) : '—';
      const cacheKey = `${code ?? 'EMPTY'}|${displayName}|${indexText}|${heat}|${isHighlighted ? 1 : 0}|${isDimmed ? 1 : 0}`;

      let tex = eng.labelTextureCache.get(cacheKey);
      if (!tex) {
        if (eng.labelTextureCache.size > 260) {
          const firstKey = eng.labelTextureCache.keys().next().value;
          if (firstKey) {
            eng.labelTextureCache.get(firstKey)?.dispose();
            eng.labelTextureCache.delete(firstKey);
          }
        }
        tex = createBinLabelTexture(
          displayName,
          indexText,
          heat,
          isHighlighted,
          isDimmed,
          eng.maxAnisotropy
        );
        eng.labelTextureCache.set(cacheKey, tex);
      }
      entry.labelMat.map = tex;
      entry.labelMat.opacity = isDimmed ? 0.35 : 0.98;
      entry.labelMat.needsUpdate = true;
    }

    eng.requestRender();
  }, [report, skus, selectedSkuCode, selectedCategory, heatFilter, editMode, selectedCellIds]);

  // 5. Smooth Camera Preset Transitions
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const { pos, target } = getCameraPresetTarget(cameraPreset, shelves);
    _targetCamPos.set(pos[0], pos[1], pos[2]);
    _targetControlsPos.set(target[0], target[1], target[2]);
    eng.cameraTransitionActive = true;
    eng.requestRender();
  }, [cameraPreset, cameraPresetSeq, shelves]);

  // 6. Auto-Focus Camera on Shelf when user clicks SKU in Ranking Table
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !focusShelfId || focusSeq === 0) return;
    const shelf = shelves.find((s) => s.shelfId === focusShelfId);
    if (!shelf) return;

    const frontDist = Math.max(3.6, shelf.cols * shelf.binWidth * 0.85);
    const sin = Math.sin(shelf.rotationY);
    const cos = Math.cos(shelf.rotationY);
    const camX = shelf.posX + sin * frontDist;
    const camZ = shelf.posZ + cos * frontDist;
    const midY = 0.24 + (shelf.rows * (shelf.binHeight + 0.06)) / 2;

    _targetCamPos.set(camX, midY + 1.1, camZ);
    _targetControlsPos.set(shelf.posX, midY, shelf.posZ);
    eng.cameraTransitionActive = true;
    eng.requestRender();
  }, [focusShelfId, focusSeq, shelves]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#EEF1F5] select-none">
      {/* Isolated WebGL canvas mount — never re-created on React UI state changes */}
      <div ref={mountRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#EEF1F5] p-6 text-center z-20">
          <p className="text-sm font-medium text-slate-800 mb-2">
            当前设备暂不支持 3D WebGL 渲染，已可切换至 2D 平面陈列图继续分析
          </p>
          <button
            type="button"
            onClick={() => onWebGLFallback?.()}
            className="min-h-[44px] px-4 py-2 bg-[#1D4ED8] text-white text-sm font-medium rounded-xl hover:bg-[#1E40AF] transition-colors"
          >
            切换至 2D 平面陈列图
          </button>
        </div>
      )}
    </div>
  );
};
