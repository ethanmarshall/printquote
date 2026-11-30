import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { GizmoHelper, GizmoViewport, OrbitControls } from '@react-three/drei';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { MeshAnalysis, Vec3 } from '../../types';
import { Icon } from '../common/Icon';
import { cx } from '../common/cx';

export interface ViewerProps {
  modelKey: string;
  positions: Float32Array | null;
  overhang: Uint8Array | null;
  analysis: MeshAnalysis | null;
  buildVolume: Vec3;
  exceeds: boolean;
  dark: boolean;
}

interface OrbitLike {
  target: THREE.Vector3;
  update: () => void;
}

function PartMesh({
  positions,
  overhang,
  showOverhang,
  wireframe,
  dark,
}: {
  positions: Float32Array;
  overhang: Uint8Array | null;
  showOverhang: boolean;
  wireframe: boolean;
  dark: boolean;
}) {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.computeVertexNormals();
    const colors = new Float32Array(positions.length);
    const base = new THREE.Color(dark ? '#2dd4bf' : '#14b8a6');
    const warn = new THREE.Color('#ef4444');
    for (let t = 0; t < positions.length / 9; t++) {
      const c = showOverhang && overhang?.[t] ? warn : base;
      for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], t * 9 + k * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeBoundingSphere();
    return g;
  }, [positions, overhang, showOverhang, dark]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <mesh geometry={geom} castShadow>
      <meshStandardMaterial vertexColors wireframe={wireframe} metalness={0.05} roughness={0.55} side={THREE.DoubleSide} />
    </mesh>
  );
}

function BuildPlate({ bv, exceeds, dark }: { bv: Vec3; exceeds: boolean; dark: boolean }) {
  const grid = useMemo(() => {
    const pts: number[] = [];
    const step = 10;
    for (let x = -bv.x / 2; x <= bv.x / 2 + 1e-6; x += step) pts.push(x, -bv.y / 2, 0, x, bv.y / 2, 0);
    for (let y = -bv.y / 2; y <= bv.y / 2 + 1e-6; y += step) pts.push(-bv.x / 2, y, 0, bv.x / 2, y, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [bv.x, bv.y]);
  const box = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(bv.x, bv.y, bv.z)), [bv.x, bv.y, bv.z]);
  return (
    <group>
      <mesh position={[0, 0, -0.05]} receiveShadow>
        <planeGeometry args={[bv.x, bv.y]} />
        <meshStandardMaterial color={dark ? '#1e293b' : '#e2e8f0'} />
      </mesh>
      <lineSegments geometry={grid} position={[0, 0, 0.01]}>
        <lineBasicMaterial color={dark ? '#334155' : '#cbd5e1'} />
      </lineSegments>
      <lineSegments geometry={box} position={[0, 0, bv.z / 2]}>
        <lineBasicMaterial color={exceeds ? '#ef4444' : dark ? '#64748b' : '#94a3b8'} transparent opacity={0.8} />
      </lineSegments>
    </group>
  );
}

const DIM_OFFSET = 2;

/** World positions and text of the X / Y / Z dimension labels. */
function dimensionLabels(a: MeshAnalysis): { pos: THREE.Vector3; text: string }[] {
  const { min, max, size } = a.bbox;
  const o = DIM_OFFSET;
  const mm = (v: number) => `${v.toFixed(1)} mm`;
  return [
    { pos: new THREE.Vector3((min.x + max.x) / 2, min.y - o - 3, 0), text: `X ${mm(size.x)}` },
    { pos: new THREE.Vector3(max.x + o + 3, (min.y + max.y) / 2, 0), text: `Y ${mm(size.y)}` },
    { pos: new THREE.Vector3(max.x + o + 3, min.y - o, (min.z + max.z) / 2), text: `Z ${mm(size.z)}` },
  ];
}

function Dimensions({ a }: { a: MeshAnalysis }) {
  const { min, max, size } = a.bbox;
  const geom = useMemo(() => {
    const o = DIM_OFFSET;
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [min.x, min.y - o, 0, max.x, min.y - o, 0, max.x + o, min.y, 0, max.x + o, max.y, 0, max.x + o, min.y - o, min.z, max.x + o, min.y - o, max.z],
        3,
      ),
    );
    return g;
  }, [min.x, min.y, min.z, max.x, max.y, max.z]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <group>
      <lineSegments geometry={geom}>
        <lineBasicMaterial color="#f59e0b" />
      </lineSegments>
      <mesh position={[a.centerOfMass.x, a.centerOfMass.y, a.centerOfMass.z]}>
        <sphereGeometry args={[Math.max(0.6, Math.max(size.x, size.y, size.z) * 0.015), 16, 16]} />
        <meshBasicMaterial color="#f59e0b" depthTest={false} transparent opacity={0.9} />
      </mesh>
    </group>
  );
}

/**
 * Moves plain DOM labels (rendered outside the canvas) to the screen position of 3D points each
 * frame. Cheaper than drei <Html>, which mounts a separate React root per label.
 */
function LabelProjector({ points, labels }: { points: THREE.Vector3[]; labels: React.RefObject<(HTMLDivElement | null)[]> }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    points.forEach((p, i) => {
      const el = labels.current[i];
      if (!el) return;
      v.copy(p).project(camera);
      const visible = v.z < 1;
      el.style.opacity = visible ? '1' : '0';
      el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
    });
  });
  return null;
}

function CameraFit({
  analysis,
  bv,
  fitKey,
  controls,
}: {
  analysis: MeshAnalysis | null;
  bv: Vec3;
  fitKey: string;
  controls: React.RefObject<OrbitLike | null>;
}) {
  const getState = useThree((s) => s.get);
  useEffect(() => {
    const camera = getState().camera as THREE.PerspectiveCamera;
    const size = analysis?.bbox.size ?? { x: bv.x / 2, y: bv.y / 2, z: bv.z / 4 };
    const center = new THREE.Vector3(0, 0, size.z / 2);
    const r = Math.max(20, Math.hypot(size.x, size.y, size.z) / 2);
    const d = (r / Math.sin((camera.fov * Math.PI) / 360)) * 1.15;
    camera.position.set(center.x + d * 0.55, center.y - d * 0.7, center.z + d * 0.45);
    camera.near = Math.max(0.1, d / 1000);
    camera.far = d * 20 + Math.max(bv.x, bv.y, bv.z) * 4;
    camera.updateProjectionMatrix();
    if (controls.current) {
      controls.current.target.copy(center);
      controls.current.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  return null;
}

export function Viewer({ modelKey, positions, overhang, analysis, buildVolume, exceeds, dark, toolbar }: ViewerProps & { toolbar?: React.ReactNode }) {
  const [wireframe, setWireframe] = useState(false);
  const [showOverhang, setShowOverhang] = useState(true);
  const [showDims, setShowDims] = useState(true);
  const [fitNonce, setFitNonce] = useState(0);
  const controls = useRef<OrbitLike | null>(null);
  const labelEls = useRef<(HTMLDivElement | null)[]>([]);
  const labels = useMemo(() => (analysis && showDims ? dimensionLabels(analysis) : null), [analysis, showDims]);
  const s = analysis?.bbox.size;
  const fitKey = `${modelKey}|${s ? `${Math.round(s.x)}x${Math.round(s.y)}x${Math.round(s.z)}` : ''}|${fitNonce}`;
  const toggle = (on: boolean) =>
    cx('rounded-md p-1.5 transition', on ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700');

  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden rounded-xl border border-slate-200 bg-gradient-to-b from-slate-100 to-slate-200 dark:border-slate-800 dark:from-slate-900 dark:to-slate-950">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 35, up: [0, 0, 1], position: [200, -250, 180] }}
        gl={{ preserveDrawingBuffer: true }}
        aria-label="3D model viewer"
      >
        <ambientLight intensity={0.55} />
        <hemisphereLight args={['#ffffff', '#64748b', 0.6]} />
        <directionalLight position={[150, -200, 300]} intensity={1.4} castShadow />
        <directionalLight position={[-200, 150, 120]} intensity={0.45} />
        <BuildPlate bv={buildVolume} exceeds={exceeds} dark={dark} />
        {positions && <PartMesh positions={positions} overhang={overhang} showOverhang={showOverhang} wireframe={wireframe} dark={dark} />}
        {positions && analysis && showDims && <Dimensions a={analysis} />}
        {positions && labels && <LabelProjector points={labels.map((l) => l.pos)} labels={labelEls} />}
        <CameraFit analysis={analysis} bv={buildVolume} fitKey={fitKey} controls={controls} />
        <OrbitControls ref={controls as never} makeDefault enableDamping dampingFactor={0.12} />
        <GizmoHelper alignment="bottom-right" margin={[56, 56]}>
          <GizmoViewport axisColors={['#ef4444', '#22c55e', '#3b82f6']} labelColor="white" />
        </GizmoHelper>
      </Canvas>

      {positions && labels && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          {labels.map((l, i) => (
            <div
              key={l.text}
              ref={(el) => {
                labelEls.current[i] = el;
              }}
              className="absolute left-0 top-0 whitespace-nowrap rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950 opacity-0"
            >
              {l.text}
            </div>
          ))}
        </div>
      )}
      <div className="absolute left-2 right-2 top-2 flex w-fit max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg bg-white/90 p-1 shadow-sm backdrop-blur dark:bg-slate-900/90">
        <button type="button" className={toggle(!wireframe)} onClick={() => setWireframe(false)} title="Shaded" aria-pressed={!wireframe}>
          <Icon name="cube" />
        </button>
        <button type="button" className={toggle(wireframe)} onClick={() => setWireframe(true)} title="Wireframe" aria-pressed={wireframe}>
          <Icon name="grid" />
        </button>
        <span className="mx-0.5 h-5 w-px bg-slate-300 dark:bg-slate-700" />
        <button
          type="button"
          className={toggle(showOverhang)}
          onClick={() => setShowOverhang((v) => !v)}
          title="Highlight overhangs that need support"
          aria-pressed={showOverhang}
        >
          <Icon name="alert" />
        </button>
        <button type="button" className={toggle(showDims)} onClick={() => setShowDims((v) => !v)} title="Dimensions and center of mass" aria-pressed={showDims}>
          <Icon name="ruler" />
        </button>
        <button type="button" className={toggle(false)} onClick={() => setFitNonce((n) => n + 1)} title="Fit view">
          <Icon name="eye" />
        </button>
        {toolbar}
      </div>
      {exceeds && (
        <div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-lg bg-red-600/95 px-3 py-2 text-xs font-medium text-white shadow sm:right-auto">
          <Icon name="alert" /> Part exceeds the machine build volume ({buildVolume.x} x {buildVolume.y} x {buildVolume.z} mm). Rotate it, scale the unit, or
          choose a larger machine.
        </div>
      )}
      {!positions && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-500">
          <div className="flex flex-col items-center gap-2">
            <Icon name="cube" className="h-10 w-10 opacity-50" />
            Import a model to see it here
          </div>
        </div>
      )}
    </div>
  );
}
