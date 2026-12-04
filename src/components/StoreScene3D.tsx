import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HEAT_META, formatIndex } from '../domain/efficiency';
import {
  computeCellLocalTransform,
  DEFAULT_FLOORPLAN,
  getShelfFootprintHalfExtents,
  getShelfGeometryMetrics,
  getShelfRadius,
  getShelfSweepAngle,
  normalizeShelfShape,
} from '../domain/geometry';
import type {
  CameraPreset,
  Cell,
  EfficiencyReport,
  GlbShellMeta,
  HeatLevel,
  Shelf,
  Sku,
  StoreFloorplan,
} from '../types/store';

interface StoreScene3DProps {
  shelves: Shelf[];
  cells: Cell[];
  skus: Sku[];
  report: EfficiencyReport;
  floorplan?: StoreFloorplan;
  glbBuffer?: ArrayBuffer | null;
  selectedSkuCode: string | null;
  selectedCategory: string | null;
  selectedShelfId?: string | null;
  heatFilter: HeatLevel | 'all';
  cameraPreset: CameraPreset;
  cameraPresetSeq: number;
  focusShelfId: string | null;
  focusSeq: number;
  editMode: boolean;
  studioMode?: boolean;
  selectedCellIds: Set<string>;
  storeName: string;
  onSelectBin: (cell: Cell) => void;
  onSelectShelf?: (shelfId: string) => void;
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
  baseLocalX: number;
  baseLocalZ: number;
  popDirX: number;
  popDirZ: number;
  currentPopOffset: number;
  targetPopOffset: number;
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

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
      obj.geometry?.dispose();
      const disposeMat = (m: THREE.Material) => {
        const std = m as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.normalMap?.dispose();
        std.roughnessMap?.dispose();
        std.metalnessMap?.dispose();
        std.emissiveMap?.dispose();
        std.aoMap?.dispose();
        m.dispose();
      };
      if (Array.isArray(obj.material)) {
        obj.material.forEach(disposeMat);
      } else if (obj.material) {
        disposeMat(obj.material);
      }
    }
  });
}

function createFloorTileTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#EBF0F5';
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
  for (let i = 0; i < 180; i++) {
    const x = (i * 97) % 512;
    const y = (i * 193) % 512;
    ctx.fillRect(x, y, 2, 2);
  }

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
  tex.repeat.set(14, 14);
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

  ctx.fillStyle = isSelected ? '#EFF6FF' : isDimmed ? '#F8FAFC' : '#FFFFFF';
  ctx.fillRect(0, 0, 256, 168);

  ctx.fillStyle = isSelected ? '#1D4ED8' : isDimmed ? '#CBD5E1' : meta.hex;
  ctx.fillRect(0, 0, 256, 26);

  ctx.strokeStyle = isSelected ? '#1D4ED8' : isDimmed ? '#E2E8F0' : '#CBD5E1';
  ctx.lineWidth = isSelected ? 10 : 4;
  ctx.strokeRect(2, 2, 252, 164);

  ctx.fillStyle = isDimmed ? '#94A3B8' : '#0F172A';
  ctx.font = '600 32px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cleanName = name || '空缸';
  const displayTitle = cleanName.length > 6 ? `${cleanName.slice(0, 6)}…` : cleanName;
  ctx.fillText(displayTitle, 128, 72);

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
  shelves: Shelf[],
  floorplan?: StoreFloorplan
): { pos: [number, number, number]; target: [number, number, number] } {
  const fp = floorplan ?? DEFAULT_FLOORPLAN;
  let minX = -fp.widthMeters / 2;
  let maxX = fp.widthMeters / 2;
  let minZ = -fp.depthMeters / 2;
  let maxZ = fp.depthMeters / 2;

  if (shelves.length > 0) {
    const xsMin = shelves.map((s) => s.posX - getShelfFootprintHalfExtents(s).halfX);
    const xsMax = shelves.map((s) => s.posX + getShelfFootprintHalfExtents(s).halfX);
    const zsMin = shelves.map((s) => s.posZ - getShelfFootprintHalfExtents(s).halfZ);
    const zsMax = shelves.map((s) => s.posZ + getShelfFootprintHalfExtents(s).halfZ);
    minX = Math.min(minX, ...xsMin);
    maxX = Math.max(maxX, ...xsMax);
    minZ = Math.min(minZ, ...zsMin);
    maxZ = Math.max(maxZ, ...zsMax);
  }

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ, 7.5);
  const scale = Math.max(0.85, Math.min(1.8, span / 10.5));

  switch (preset) {
    case 'aisle':
      return {
        pos: [cx - 4.4 * scale, 2.5, cz + 4.8 * scale],
        target: [cx + 0.5, 1.0, cz - 1.0],
      };
    case 'wall': {
      const wallShelves = shelves.filter((s) => s.type === 'wall');
      const wx =
        wallShelves.length > 0
          ? wallShelves.reduce((acc, s) => acc + s.posX, 0) / wallShelves.length
          : cx;
      const wz = wallShelves[0]?.posZ ?? -fp.depthMeters / 2 + 0.6;
      return {
        pos: [wx, 2.3, wz + 5.8 * scale],
        target: [wx, 1.15, wz],
      };
    }
    case 'island': {
      const islandShelves = shelves.filter(
        (s) => s.type === 'island' || s.type === 'endcap' || normalizeShelfShape(s.shape) !== 'rect'
      );
      const ix =
        islandShelves.length > 0
          ? islandShelves.reduce((acc, s) => acc + s.posX, 0) / islandShelves.length
          : cx;
      const iz =
        islandShelves.length > 0
          ? islandShelves.reduce((acc, s) => acc + s.posZ, 0) / islandShelves.length
          : cz;
      return {
        pos: [ix + 3.9 * scale, 3.2, iz + 4.4 * scale],
        target: [ix, 0.85, iz],
      };
    }
    case 'overview':
    default:
      return {
        pos: [cx + 4.4 * scale, 6.4 * scale, cz + 7.8 * scale],
        target: [cx, 0.85, cz - 0.3],
      };
  }
}

export const StoreScene3D: React.FC<StoreScene3DProps> = ({
  shelves,
  cells,
  skus,
  report,
  floorplan,
  glbBuffer,
  selectedSkuCode,
  selectedCategory,
  selectedShelfId,
  heatFilter,
  cameraPreset,
  cameraPresetSeq,
  focusShelfId,
  focusSeq,
  editMode,
  studioMode = false,
  selectedCellIds,
  storeName,
  onSelectBin,
  onSelectShelf,
  onClearSelection,
  onWebGLFallback,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const callbacksRef = useRef({
    onSelectBin,
    onSelectShelf,
    onClearSelection,
    onWebGLFallback,
    studioMode,
  });
  callbacksRef.current = {
    onSelectBin,
    onSelectShelf,
    onClearSelection,
    onWebGLFallback,
    studioMode,
  };

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    roomGroup: THREE.Group;
    glbContainer: THREE.Group;
    glbModelRoot: THREE.Object3D | null;
    storeGroup: THREE.Group;
    binEntries: BinMeshEntry[];
    clickableMeshes: THREE.Object3D[];
    labelTextureCache: Map<string, THREE.CanvasTexture>;
    isSoftwareGl: boolean;
    maxAnisotropy: number;
    cameraTransitionActive: boolean;
    requestRender: () => void;
    disposeStoreGeometry: () => void;
  } | null>(null);

  // 1. Mount WebGL Renderer, Studio Lighting, Infinite Floor & Controls ONCE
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
    scene.fog = new THREE.Fog('#EEF1F5', 20, 48);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(4.4, 6.4, 7.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.screenSpacePanning = false;
    controls.minDistance = 2.4;
    controls.maxDistance = 32;
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.target.set(0, 0.85, -0.5);
    controls.update();

    const hemiLight = new THREE.HemisphereLight('#F4F8FF', '#CBD5E1', 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF8EE', 1.55);
    keyLight.position.set(8.5, 14, 9.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#DBEAFE', 0.55);
    rimLight.position.set(-9, 7, -8);
    scene.add(rimLight);

    // Architectural Showroom Base Floor
    const floorTex = createFloorTileTexture(maxAnisotropy);
    const floorGeo = new THREE.PlaneGeometry(60, 60);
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

    const roomGroup = new THREE.Group();
    scene.add(roomGroup);

    const glbContainer = new THREE.Group();
    scene.add(glbContainer);

    const storeGroup = new THREE.Group();
    scene.add(storeGroup);

    const labelTextureCache = new Map<string, THREE.CanvasTexture>();
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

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

        // Smooth radial + linear bin pop-out damping on selection
        if (eng) {
          for (const entry of eng.binEntries) {
            const diff = Math.abs(entry.currentPopOffset - entry.targetPopOffset);
            if (diff > 0.0015) {
              entry.currentPopOffset = THREE.MathUtils.damp(
                entry.currentPopOffset,
                entry.targetPopOffset,
                12,
                dt
              );
              entry.group.position.x = entry.baseLocalX + entry.popDirX * entry.currentPopOffset;
              entry.group.position.z = entry.baseLocalZ + entry.popDirZ * entry.currentPopOffset;
              needsMoreFrames = true;
            } else if (diff > 0) {
              entry.currentPopOffset = entry.targetPopOffset;
              entry.group.position.x = entry.baseLocalX + entry.popDirX * entry.currentPopOffset;
              entry.group.position.z = entry.baseLocalZ + entry.popDirZ * entry.currentPopOffset;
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
      disposeObject3D(storeGroup);
      storeGroup.clear();
    };

    engineRef.current = {
      renderer,
      scene,
      camera,
      controls,
      roomGroup,
      glbContainer,
      glbModelRoot: null,
      storeGroup,
      binEntries: [],
      clickableMeshes: [],
      labelTextureCache,
      isSoftwareGl,
      maxAnisotropy,
      cameraTransitionActive: false,
      requestRender,
      disposeStoreGeometry,
    };

    const onControlStart = () => {
      if (engineRef.current) {
        engineRef.current.cameraTransitionActive = false;
      }
    };
    const onControlChange = () => requestRender();
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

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
        const userData = hits[0].object.userData as { cell?: Cell; shelfId?: string };
        if (callbacksRef.current.studioMode && userData.shelfId) {
          callbacksRef.current.onSelectShelf?.(userData.shelfId);
          return;
        }
        if (userData.cell) {
          if (callbacksRef.current.studioMode) {
            callbacksRef.current.onSelectShelf?.(userData.cell.shelfId);
          } else {
            callbacksRef.current.onSelectBin(userData.cell);
          }
          return;
        }
      }
      callbacksRef.current.onClearSelection();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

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
      disposeObject3D(roomGroup);
      disposeObject3D(glbContainer);
      labelTextureCache.forEach((tex) => tex.dispose());
      labelTextureCache.clear();
      floorTex.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      envTex.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, []);

  // 2. Rebuild Dynamic Store Floorplan Shell & Rear Brand Wall whenever dimensions/storeName/GLB visibility change
  const hasVisibleGlb = Boolean(glbBuffer && floorplan?.glbShell?.visible !== false);
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    disposeObject3D(eng.roomGroup);
    eng.roomGroup.clear();

    const fp = floorplan ?? DEFAULT_FLOORPLAN;
    const W = Math.max(4, fp.widthMeters);
    const D = Math.max(4, fp.depthMeters);
    const wallH = Math.max(2.4, fp.wallHeight || 3.1);

    // Shop-in-shop Floor Zone Mat
    const zoneMat = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({
        color: '#F8FAFC',
        roughness: 0.82,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    zoneMat.rotation.x = -Math.PI / 2;
    zoneMat.position.set(0, 0.014, 0);
    zoneMat.receiveShadow = true;
    eng.roomGroup.add(zoneMat);

    // Subtle zone border frame
    const borderLine = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(W, 0.02, D)),
      new THREE.LineBasicMaterial({ color: '#94A3B8' })
    );
    borderLine.position.set(0, 0.02, 0);
    eng.roomGroup.add(borderLine);

    // Subtle 1m metric grid on floor in Studio mode for precise visual alignment
    if (studioMode) {
      const divisions = Math.max(4, Math.round(Math.max(W, D)));
      const grid = new THREE.GridHelper(Math.max(W, D), divisions, '#CBD5E1', '#E2E8F0');
      grid.position.set(0, 0.018, 0);
      grid.scale.set(W / Math.max(W, D), 1, D / Math.max(W, D));
      eng.roomGroup.add(grid);
    }

    // Synthetic Rear Feature Wall + Brand Banner (hidden when 3ds Max GLB shell is active)
    if (!hasVisibleGlb) {
      const rearZ = -D / 2 - 0.08;
      const rearWall = new THREE.Mesh(
        new THREE.BoxGeometry(W, wallH, 0.16),
        new THREE.MeshStandardMaterial({
          color: '#F1F5F9',
          roughness: 0.88,
          metalness: 0.02,
        })
      );
      rearWall.position.set(0, wallH / 2, rearZ);
      rearWall.receiveShadow = true;
      eng.roomGroup.add(rearWall);

      const baseBoard = new THREE.Mesh(
        new THREE.BoxGeometry(W + 0.04, 0.14, 0.2),
        new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 })
      );
      baseBoard.position.set(0, 0.07, rearZ + 0.01);
      eng.roomGroup.add(baseBoard);

      const bannerW = Math.min(4.0, Math.max(2.6, W * 0.36));
      const tex = createWallBrandBannerTexture(storeName || '店中店陈列沙盘', eng.maxAnisotropy);
      const signBoard = new THREE.Mesh(
        new THREE.PlaneGeometry(bannerW, bannerW * 0.156),
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.45,
          metalness: 0.05,
        })
      );
      signBoard.position.set(0, wallH - 0.42, rearZ + 0.09);
      eng.roomGroup.add(signBoard);
    }

    // Irregular floorplan composition blocks: extension slabs, curved foyers, corner cutouts, and structural pillars
    const blocks = floorplan?.floorBlocks ?? [];
    for (const blk of blocks) {
      const bw = Math.max(0.3, blk.w);
      const bd = Math.max(0.3, blk.d);

      if (blk.kind === 'rect') {
        const extSlab = new THREE.Mesh(
          new THREE.BoxGeometry(bw, 0.028, bd),
          new THREE.MeshStandardMaterial({
            color: '#F8FAFC',
            roughness: 0.82,
            metalness: 0.02,
          })
        );
        extSlab.position.set(blk.x, 0.015, blk.z);
        extSlab.receiveShadow = true;
        eng.roomGroup.add(extSlab);

        const extEdge = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(bw, 0.032, bd)),
          new THREE.LineBasicMaterial({ color: '#64748B' })
        );
        extEdge.position.set(blk.x, 0.018, blk.z);
        eng.roomGroup.add(extEdge);
      } else if (blk.kind === 'arc') {
        const radius = Math.max(bw / 2, 0.5);
        const arcSlab = new THREE.Mesh(
          new THREE.CylinderGeometry(radius, radius, 0.03, 36, 1, false, -Math.PI / 2, Math.PI),
          new THREE.MeshStandardMaterial({
            color: '#F8FAFC',
            roughness: 0.82,
            metalness: 0.02,
          })
        );
        arcSlab.scale.set(1, 1, Math.max(0.35, bd / radius));
        arcSlab.position.set(blk.x, 0.016, blk.z);
        arcSlab.receiveShadow = true;
        eng.roomGroup.add(arcSlab);
      } else if (blk.kind === 'cutout') {
        // Architectural missing corner / stairwell / elevator core block
        const cutH = Math.min(wallH * 0.78, 2.2);
        const cutMesh = new THREE.Mesh(
          new THREE.BoxGeometry(bw, cutH, bd),
          new THREE.MeshStandardMaterial({
            color: '#E2E8F0',
            roughness: 0.86,
            metalness: 0.03,
          })
        );
        cutMesh.position.set(blk.x, cutH / 2, blk.z);
        cutMesh.castShadow = !eng.isSoftwareGl;
        cutMesh.receiveShadow = true;
        eng.roomGroup.add(cutMesh);

        const cutEdge = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(bw, cutH, bd)),
          new THREE.LineBasicMaterial({ color: '#94A3B8' })
        );
        cutEdge.position.set(blk.x, cutH / 2, blk.z);
        eng.roomGroup.add(cutEdge);
      } else if (blk.kind === 'pillar') {
        const pillarH = wallH * 0.94;
        const pillarMesh = new THREE.Mesh(
          new THREE.BoxGeometry(bw, pillarH, bd),
          new THREE.MeshStandardMaterial({
            color: '#E2E8F0',
            roughness: 0.75,
            metalness: 0.05,
          })
        );
        pillarMesh.position.set(blk.x, pillarH / 2, blk.z);
        pillarMesh.castShadow = !eng.isSoftwareGl;
        pillarMesh.receiveShadow = true;
        eng.roomGroup.add(pillarMesh);

        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(bw + 0.08, 0.14, bd + 0.08),
          new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.65 })
        );
        plinth.position.set(blk.x, 0.07, blk.z);
        eng.roomGroup.add(plinth);
      }
    }

    eng.requestRender();
  }, [
    floorplan?.widthMeters,
    floorplan?.depthMeters,
    floorplan?.wallHeight,
    floorplan?.entranceSide,
    floorplan?.floorBlocks,
    storeName,
    hasVisibleGlb,
    studioMode,
  ]);

  // 3. Parse 3ds Max GLB / GLTF Shell when binary buffer changes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    disposeObject3D(eng.glbContainer);
    eng.glbContainer.clear();
    eng.glbModelRoot = null;

    if (!glbBuffer) {
      eng.requestRender();
      return;
    }

    let cancelled = false;
    const loader = new GLTFLoader();
    // Slice buffer so parsing never detaches the React state's ArrayBuffer
    const clonedBuf = glbBuffer.slice(0);

    loader.parse(
      clonedBuf,
      '',
      (gltf) => {
        if (cancelled || !engineRef.current) {
          disposeObject3D(gltf.scene);
          return;
        }
        const root = gltf.scene;
        // Auto-center XZ and seat bottom flush on y = 0
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
          const center = new THREE.Vector3();
          box.getCenter(center);
          root.position.set(-center.x, -box.min.y, -center.z);
        }

        const pivot = new THREE.Group();
        pivot.add(root);
        pivot.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.receiveShadow = true;
            obj.castShadow = !eng.isSoftwareGl;
          }
        });

        eng.glbContainer.add(pivot);
        eng.glbModelRoot = pivot;

        // Apply initial calibration immediately
        const meta = floorplan?.glbShell;
        if (meta) {
          applyGlbTransform(pivot, meta);
        }
        eng.requestRender();
      },
      (err) => {
        console.warn('[StoreScene3D] GLB parse failed:', err);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [glbBuffer]);

  // 4. Live GLB Shell Transform / Opacity Calibration (zero re-parse!)
  const glbMeta = floorplan?.glbShell;
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !eng.glbModelRoot || !glbMeta) return;
    applyGlbTransform(eng.glbModelRoot, glbMeta);
    eng.requestRender();
  }, [
    glbMeta?.scale,
    glbMeta?.offsetX,
    glbMeta?.offsetY,
    glbMeta?.offsetZ,
    glbMeta?.rotationY,
    glbMeta?.opacity,
    glbMeta?.visible,
  ]);

  // 5. Rebuild Composite 3D Shelves & Bins (rect, round 360°, arc curved)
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

    const kickHeight = 0.24;
    const deckThickness = 0.032;

    for (const shelf of shelves) {
      const shape = normalizeShelfShape(shelf.shape);
      const metrics = getShelfGeometryMetrics(shelf);
      const shelfGroup = new THREE.Group();
      shelfGroup.position.set(shelf.posX, shelf.posY, shelf.posZ);
      shelfGroup.rotation.y = shelf.rotationY;

      const totalH = metrics.totalHeight;
      const isShelfSelected = Boolean(studioMode && selectedShelfId === shelf.shelfId);
      const accentColor =
        shape === 'round'
          ? '#0284C7'
          : shape === 'arc'
          ? '#059669'
          : shelf.type === 'wall'
          ? '#1D4ED8'
          : shelf.type === 'endcap'
          ? '#059669'
          : '#0EA5E9';

      if (shape === 'rect') {
        const totalW = metrics.maxDisplayWidth + 0.14;
        const depth = metrics.maxDepth + 0.1;

        const plinth = new THREE.Mesh(
          new THREE.BoxGeometry(totalW, kickHeight, depth),
          new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.72, metalness: 0.12 })
        );
        plinth.position.set(0, kickHeight / 2, 0);
        plinth.castShadow = !eng.isSoftwareGl;
        plinth.receiveShadow = true;
        if (studioMode) {
          plinth.layers.enable(1);
          plinth.userData = { shelfId: shelf.shelfId };
          eng.clickableMeshes.push(plinth);
        }
        shelfGroup.add(plinth);

        const topTier = metrics.tiers[0];
        const isTaperedPyramid =
          metrics.tiers.length > 1 &&
          metrics.tiers.some((t) => t.rowDisplayWidth < metrics.maxDisplayWidth - 0.14);

        const uprightDepth = Math.min(
          depth * 0.92,
          Math.max(0.28, (topTier?.tierDepth ?? shelf.binDepth) + 0.08)
        );
        const uprightGeo = new THREE.BoxGeometry(0.055, totalH, uprightDepth);
        const uprightMat = new THREE.MeshStandardMaterial({
          color: '#94A3B8',
          metalness: 0.78,
          roughness: 0.28,
        });
        const uprightZ = -depth / 2 + uprightDepth / 2 + 0.01;
        const uprightSpanW = isTaperedPyramid
          ? Math.max(0.8, (topTier?.rowDisplayWidth ?? metrics.maxDisplayWidth) + 0.1)
          : totalW;
        const leftUpright = new THREE.Mesh(uprightGeo, uprightMat);
        leftUpright.position.set(-uprightSpanW / 2 + 0.028, totalH / 2, uprightZ);
        leftUpright.castShadow = !eng.isSoftwareGl;
        shelfGroup.add(leftUpright);

        const rightUpright = new THREE.Mesh(uprightGeo.clone(), uprightMat.clone());
        rightUpright.position.set(uprightSpanW / 2 - 0.028, totalH / 2, uprightZ);
        rightUpright.castShadow = !eng.isSoftwareGl;
        shelfGroup.add(rightUpright);

        const backBoard = new THREE.Mesh(
          new THREE.BoxGeometry(uprightSpanW - 0.06, totalH - 0.06, 0.035),
          new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.85, metalness: 0.02 })
        );
        backBoard.position.set(0, totalH / 2, -depth / 2 + 0.02);
        backBoard.receiveShadow = true;
        shelfGroup.add(backBoard);

        for (const tier of metrics.tiers) {
          const deckY = tier.deckY;
          const deckW = isTaperedPyramid
            ? Math.min(totalW - 0.04, Math.max(0.6, tier.rowDisplayWidth + 0.08))
            : totalW - 0.08;
          const deckD = Math.min(depth - 0.04, tier.tierDepth + 0.06);
          const deckZ = -depth / 2 + 0.035 + deckD / 2;
          const deck = new THREE.Mesh(
            new THREE.BoxGeometry(deckW, deckThickness, deckD),
            new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.58, metalness: 0.04 })
          );
          deck.position.set(0, deckY - deckThickness / 2, deckZ);
          deck.receiveShadow = true;
          shelfGroup.add(deck);

          const rail = new THREE.Mesh(
            new THREE.BoxGeometry(deckW, 0.034, 0.016),
            new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.65, roughness: 0.3 })
          );
          rail.position.set(0, deckY - deckThickness / 2, deckZ + deckD / 2 - 0.008);
          shelfGroup.add(rail);
        }

        const topDeckW = isTaperedPyramid
          ? Math.min(totalW + 0.02, Math.max(0.8, (topTier?.rowDisplayWidth ?? metrics.maxDisplayWidth) + 0.14))
          : totalW + 0.02;
        const topDeckD = Math.min(depth, (topTier?.tierDepth ?? shelf.binDepth) + 0.1);
        const capZ = -depth / 2 + topDeckD / 2;
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(topDeckW, 0.05, topDeckD + 0.02),
          new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.5, metalness: 0.25 })
        );
        cap.position.set(0, totalH - 0.025, capZ);
        shelfGroup.add(cap);

        const roleLabel =
          shelf.type === 'wall' ? '靠墙架' : shelf.type === 'endcap' ? '端头架' : '中岛柜';
        const typeText = `${roleLabel} · ${shelf.rows}层(${metrics.totalCells}格) · ${metrics.totalVolumeM3.toFixed(2)}m³`;
        const signTex = createHeaderSignTexture(shelf.name, typeText, accentColor, eng.maxAnisotropy);
        const headerBox = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(1.1, topDeckW - 0.04), 0.26, 0.05),
          [
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshBasicMaterial({ map: signTex }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          ]
        );
        headerBox.position.set(0, totalH + 0.13, capZ + topDeckD / 2 - 0.02);
        shelfGroup.add(headerBox);

        if (isShelfSelected) {
          const halo = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(totalW + 0.16, 0.05, depth + 0.16)),
            new THREE.LineBasicMaterial({ color: '#1D4ED8' })
          );
          halo.position.set(0, 0.03, 0);
          shelfGroup.add(halo);
        }
      } else if (shape === 'round') {
        const outerR = getShelfRadius(shelf);
        const maxRadialD = Math.min(metrics.maxDepth, Math.max(0.32, outerR * 0.48));
        const coreR = Math.max(0.24, outerR - maxRadialD);

        // 1. Cylindrical Charcoal Kickplate Plinth
        const plinth = new THREE.Mesh(
          new THREE.CylinderGeometry(outerR + 0.04, outerR + 0.07, kickHeight, 48),
          new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.72, metalness: 0.14 })
        );
        plinth.position.set(0, kickHeight / 2, 0);
        plinth.castShadow = !eng.isSoftwareGl;
        plinth.receiveShadow = true;
        if (studioMode) {
          plinth.layers.enable(1);
          plinth.userData = { shelfId: shelf.shelfId };
          eng.clickableMeshes.push(plinth);
        }
        shelfGroup.add(plinth);

        // 2. Central Brushed-Aluminum Core Column
        const coreCol = new THREE.Mesh(
          new THREE.CylinderGeometry(coreR, coreR, totalH - 0.04, 36),
          new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.45, metalness: 0.25 })
        );
        coreCol.position.set(0, (totalH - 0.04) / 2, 0);
        coreCol.castShadow = !eng.isSoftwareGl;
        coreCol.receiveShadow = true;
        shelfGroup.add(coreCol);

        // 3. Stepped Circular Tier Decks + Metallic Price Edge Rings
        for (const tier of metrics.tiers) {
          const deckY = tier.deckY;
          const tierBinD = Math.min(tier.tierDepth, Math.max(0.26, outerR * 0.52));
          const tierDeckR = Math.min(outerR + 0.04, coreR + tierBinD + 0.03);
          const deck = new THREE.Mesh(
            new THREE.CylinderGeometry(tierDeckR, tierDeckR, deckThickness, 48),
            new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.56, metalness: 0.04 })
          );
          deck.position.set(0, deckY - deckThickness / 2, 0);
          deck.receiveShadow = true;
          shelfGroup.add(deck);

          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(tierDeckR + 0.005, 0.015, 10, 48),
            new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.72, roughness: 0.26 })
          );
          ring.rotation.x = Math.PI / 2;
          ring.position.set(0, deckY - deckThickness / 2, 0);
          shelfGroup.add(ring);
        }

        // 4. Top Circular Crown & Overhead Fascia Pillar Sign
        const crown = new THREE.Mesh(
          new THREE.CylinderGeometry(coreR + 0.14, outerR * 0.92, 0.07, 48),
          new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.42, metalness: 0.28 })
        );
        crown.position.set(0, totalH - 0.035, 0);
        shelfGroup.add(crown);

        const signTex = createHeaderSignTexture(
          shelf.name,
          `360° 圆形岛台 · ${shelf.rows}层(${metrics.totalCells}格) · ${metrics.totalVolumeM3.toFixed(2)}m³`,
          accentColor,
          eng.maxAnisotropy
        );
        const signW = Math.min(2.1, Math.max(1.2, outerR * 1.15));
        const headerBox = new THREE.Mesh(
          new THREE.BoxGeometry(signW, 0.28, 0.08),
          [
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshBasicMaterial({ map: signTex }),
            new THREE.MeshBasicMaterial({ map: signTex }),
          ]
        );
        headerBox.position.set(0, totalH + 0.18, 0);
        shelfGroup.add(headerBox);

        if (isShelfSelected) {
          const ringGeo = new THREE.RingGeometry(outerR + 0.12, outerR + 0.19, 48);
          const halo = new THREE.Mesh(
            ringGeo,
            new THREE.MeshBasicMaterial({ color: '#1D4ED8', side: THREE.DoubleSide })
          );
          halo.rotation.x = -Math.PI / 2;
          halo.position.set(0, 0.03, 0);
          shelfGroup.add(halo);
        }
      } else {
        // Curved Arc Showcase Fixture (default 180°)
        const outerR = getShelfRadius(shelf);
        const sweep = getShelfSweepAngle(shelf);
        const startA =
          typeof shelf.startAngle === 'number' && Number.isFinite(shelf.startAngle)
            ? shelf.startAngle
            : -sweep / 2;
        const maxRadialD = Math.min(metrics.maxDepth, Math.max(0.32, outerR * 0.48));
        const coreR = Math.max(0.2, outerR - maxRadialD);

        const plinth = new THREE.Mesh(
          new THREE.CylinderGeometry(outerR + 0.04, outerR + 0.06, kickHeight, 36, 1, false, startA, sweep),
          new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.72, metalness: 0.14 })
        );
        plinth.position.set(0, kickHeight / 2, 0);
        plinth.castShadow = !eng.isSoftwareGl;
        plinth.receiveShadow = true;
        if (studioMode) {
          plinth.layers.enable(1);
          plinth.userData = { shelfId: shelf.shelfId };
          eng.clickableMeshes.push(plinth);
        }
        shelfGroup.add(plinth);

        const innerCore = new THREE.Mesh(
          new THREE.CylinderGeometry(coreR, coreR, totalH - 0.05, 28, 1, false, startA, sweep),
          new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.75, metalness: 0.08 })
        );
        innerCore.position.set(0, (totalH - 0.05) / 2, 0);
        shelfGroup.add(innerCore);

        // Two metallic end-cap posts at startA and startA + sweep
        const postMat = new THREE.MeshStandardMaterial({
          color: '#94A3B8',
          metalness: 0.78,
          roughness: 0.28,
        });
        for (const edgeAngle of [startA, startA + sweep]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, totalH, 12), postMat);
          post.position.set(Math.sin(edgeAngle) * outerR, totalH / 2, Math.cos(edgeAngle) * outerR);
          shelfGroup.add(post);
        }

        for (const tier of metrics.tiers) {
          const deckY = tier.deckY;
          const tierBinD = Math.min(tier.tierDepth, Math.max(0.26, outerR * 0.52));
          const tierDeckR = Math.min(outerR + 0.04, coreR + tierBinD + 0.03);
          const deck = new THREE.Mesh(
            new THREE.CylinderGeometry(
              tierDeckR,
              tierDeckR,
              deckThickness,
              36,
              1,
              false,
              startA,
              sweep
            ),
            new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.56, metalness: 0.04 })
          );
          deck.position.set(0, deckY - deckThickness / 2, 0);
          deck.receiveShadow = true;
          shelfGroup.add(deck);
        }

        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(outerR + 0.03, outerR + 0.03, 0.05, 36, 1, false, startA, sweep),
          new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.48, metalness: 0.22 })
        );
        cap.position.set(0, totalH - 0.025, 0);
        shelfGroup.add(cap);

        const signTex = createHeaderSignTexture(
          shelf.name,
          `弧形端头 · ${shelf.rows}层(${metrics.totalCells}格) · ${metrics.totalVolumeM3.toFixed(2)}m³`,
          accentColor,
          eng.maxAnisotropy
        );
        const midAngle = startA + sweep / 2;
        const headerBox = new THREE.Mesh(
          new THREE.BoxGeometry(Math.min(2.0, outerR * 1.15), 0.26, 0.06),
          [
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
            new THREE.MeshBasicMaterial({ map: signTex }),
            new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.6 }),
          ]
        );
        headerBox.position.set(
          Math.sin(midAngle) * (outerR * 0.55),
          totalH + 0.15,
          Math.cos(midAngle) * (outerR * 0.55)
        );
        headerBox.rotation.y = midAngle;
        shelfGroup.add(headerBox);

        if (isShelfSelected) {
          const halo = new THREE.Mesh(
            new THREE.RingGeometry(outerR + 0.1, outerR + 0.17, 36),
            new THREE.MeshBasicMaterial({ color: '#1D4ED8', side: THREE.DoubleSide })
          );
          halo.rotation.x = -Math.PI / 2;
          halo.position.set(0, 0.03, 0);
          shelfGroup.add(halo);
        }
      }

      // Clickable Acrylic Snack Bin Modules (unified across rect, round, arc, & variable tiers!)
      const shelfCells = cellsByShelf.get(shelf.shelfId) ?? [];
      for (const cell of shelfCells) {
        const tf = computeCellLocalTransform(shelf, cell.row, cell.col);
        const binW = tf.effectiveBinWidth;
        const binH = tf.effectiveBinHeight;
        const binD = tf.effectiveBinDepth;

        const binGroup = new THREE.Group();
        binGroup.position.set(tf.localX, tf.localY, tf.localZ);
        binGroup.rotation.y = tf.localRotY;

        const trayMesh = new THREE.Mesh(
          new THREE.BoxGeometry(binW - 0.02, binH - 0.03, binD - 0.05),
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

        const bodyMat = new THREE.MeshStandardMaterial({
          color: 0xcbd5e1,
          roughness: 0.42,
          metalness: 0.05,
          transparent: true,
          opacity: 0.94,
        });
        const bodyW = Math.max(0.18, binW - 0.055);
        const bodyH = Math.max(0.16, binH - 0.085);
        const bodyD = Math.max(0.18, binD - 0.09);
        const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyD), bodyMat);
        bodyMesh.position.y = -0.015;
        bodyMesh.castShadow = !eng.isSoftwareGl;
        bodyMesh.receiveShadow = true;
        bodyMesh.layers.enable(1);
        bodyMesh.userData = { cell, shelfId: shelf.shelfId };
        binGroup.add(bodyMesh);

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
        labelMesh.userData = { cell, shelfId: shelf.shelfId };
        binGroup.add(labelMesh);

        const outlineGeo = new THREE.EdgesGeometry(
          new THREE.BoxGeometry(binW - 0.01, binH - 0.02, binD - 0.03)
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
          baseLocalX: tf.localX,
          baseLocalZ: tf.localZ,
          popDirX: Math.sin(tf.localRotY),
          popDirZ: Math.cos(tf.localRotY),
          currentPopOffset: 0,
          targetPopOffset: 0,
        });
      }

      eng.storeGroup.add(shelfGroup);
    }

    if (!eng.isSoftwareGl) {
      eng.renderer.compile(eng.scene, eng.camera);
    }
    eng.requestRender();
  }, [shelves, cells, studioMode, selectedShelfId]);

  // 6. Update Bin Colors, Labels, Focus Dimming & Edit Selection (zero geometry rebuild!)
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

      const isStudioSelectedShelf = Boolean(studioMode && selectedShelfId === entry.shelf.shelfId);
      const isEditSelected = editMode && selectedCellIds.has(entry.cell.cellId);
      const isSkuSelected = !editMode && !studioMode && Boolean(selectedSkuCode && code === selectedSkuCode);
      const isCategoryMatch =
        studioMode || !selectedCategory || (metric?.category ?? skuInfo?.category) === selectedCategory;
      const isHeatMatch = studioMode || heatFilter === 'all' || (code !== null && heat === heatFilter);

      let isDimmed = false;
      if (studioMode) {
        isDimmed = Boolean(selectedShelfId && !isStudioSelectedShelf);
      } else if (editMode) {
        isDimmed = selectedCellIds.size > 0 && !isEditSelected;
      } else if (selectedSkuCode) {
        isDimmed = !isSkuSelected;
      } else if (!isCategoryMatch || !isHeatMatch) {
        isDimmed = true;
      }

      const isHighlighted = isEditSelected || isSkuSelected;

      entry.bodyMat.color.setHex(
        isEditSelected ? 0x2563eb : isStudioSelectedShelf && !code ? 0x3b82f6 : heatColor
      );
      entry.bodyMat.opacity = isDimmed ? 0.25 : code ? 0.94 : 0.48;
      entry.bodyMat.emissive.setHex(isHighlighted || isStudioSelectedShelf ? 0x1d4ed8 : 0x000000);
      entry.bodyMat.emissiveIntensity = isHighlighted ? 0.22 : isStudioSelectedShelf ? 0.08 : 0;

      entry.outlineMat.opacity = isHighlighted ? 1 : 0;
      entry.targetPopOffset = isHighlighted ? 0.08 : 0;

      const displayName = code
        ? metric?.name ?? skuInfo?.name ?? code
        : studioMode
        ? `L${entry.shelf.rows - entry.cell.row}-${entry.cell.col + 1}`
        : '空缸';
      const indexText = code ? formatIndex(metric?.index ?? null) : '—';
      const cacheKey = `${code ?? 'EMPTY'}|${displayName}|${indexText}|${heat}|${isHighlighted ? 1 : 0}|${isDimmed ? 1 : 0}`;

      let tex = eng.labelTextureCache.get(cacheKey);
      if (!tex) {
        if (eng.labelTextureCache.size > 280) {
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
  }, [
    report,
    skus,
    selectedSkuCode,
    selectedCategory,
    selectedShelfId,
    heatFilter,
    editMode,
    studioMode,
    selectedCellIds,
  ]);

  // 7. Smooth Camera Preset Transitions
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const { pos, target } = getCameraPresetTarget(cameraPreset, shelves, floorplan);
    _targetCamPos.set(pos[0], pos[1], pos[2]);
    _targetControlsPos.set(target[0], target[1], target[2]);
    eng.cameraTransitionActive = true;
    eng.requestRender();
  }, [cameraPreset, cameraPresetSeq]);

  // 8. Auto-Focus Camera on Shelf
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !focusShelfId || focusSeq === 0) return;
    const shelf = shelves.find((s) => s.shelfId === focusShelfId);
    if (!shelf) return;

    const shape = normalizeShelfShape(shelf.shape);
    const midY = 0.24 + (shelf.rows * (shelf.binHeight + 0.06)) / 2;

    if (shape === 'round') {
      const r = getShelfRadius(shelf);
      const dist = Math.max(3.8, r * 2.8);
      _targetCamPos.set(shelf.posX + dist * 0.65, midY + 1.8, shelf.posZ + dist * 0.78);
      _targetControlsPos.set(shelf.posX, midY, shelf.posZ);
    } else {
      const frontDist = Math.max(3.6, shelf.cols * shelf.binWidth * 0.85);
      const sin = Math.sin(shelf.rotationY);
      const cos = Math.cos(shelf.rotationY);
      _targetCamPos.set(
        shelf.posX + sin * frontDist,
        midY + 1.1,
        shelf.posZ + cos * frontDist
      );
      _targetControlsPos.set(shelf.posX, midY, shelf.posZ);
    }

    eng.cameraTransitionActive = true;
    eng.requestRender();
  }, [focusShelfId, focusSeq, shelves]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#EEF1F5] select-none">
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

function applyGlbTransform(pivot: THREE.Object3D, meta: GlbShellMeta): void {
  const s = Math.max(0.05, Math.min(20, meta.scale || 1));
  pivot.visible = meta.visible !== false;
  pivot.scale.set(s, s, s);
  pivot.position.set(meta.offsetX || 0, meta.offsetY || 0, meta.offsetZ || 0);
  pivot.rotation.y = meta.rotationY || 0;

  const opacity = Math.max(0.1, Math.min(1, meta.opacity ?? 1));
  pivot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        m.transparent = opacity < 0.99;
        m.opacity = opacity;
        m.needsUpdate = true;
      }
    }
  });
}
