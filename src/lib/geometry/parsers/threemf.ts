import { unzipSync, strFromU8 } from 'fflate';
import type { LengthUnit } from '../../../types';
import type { ParsedMesh } from './types';

// 3MF is a zip with XML model parts. DOMParser is not available in workers, so this uses a
// small attribute scanner that handles the core spec: meshes, components, build items,
// transforms, and the model unit.

type Mat = number[]; // 3MF 3x4 affine, row-major as written: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
const IDENT: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseTransform(s: string | undefined): Mat {
  if (!s) return IDENT;
  const v = s.trim().split(/\s+/).map(Number);
  return v.length === 12 && v.every(Number.isFinite) ? v : IDENT;
}

// 3MF uses row vectors: p' = p * M
function mul(a: Mat, b: Mat): Mat {
  const A = [
    [a[0], a[1], a[2]],
    [a[3], a[4], a[5]],
    [a[6], a[7], a[8]],
    [a[9], a[10], a[11]],
  ];
  const B = [
    [b[0], b[1], b[2]],
    [b[3], b[4], b[5]],
    [b[6], b[7], b[8]],
    [b[9], b[10], b[11]],
  ];
  const r: number[] = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) r.push(A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j] + (i === 3 ? B[3][j] : 0));
  return r;
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(tag);
  return m ? m[1] : undefined;
};

interface ObjDef {
  verts: Float64Array | null;
  tris: Uint32Array | null;
  components: { objectId: string; transform: Mat; path?: string }[];
}

function parseModelXml(xml: string): {
  unit: LengthUnit | null;
  unitRaw: string;
  objects: Map<string, ObjDef>;
  items: { objectId: string; transform: Mat; path?: string }[];
} {
  const modelTag = /<(?:\w+:)?model\b[^>]*>/.exec(xml)?.[0] ?? '';
  const unitRaw = attr(modelTag, 'unit') ?? 'millimeter';
  const unitMap: Record<string, LengthUnit> = { millimeter: 'mm', centimeter: 'cm', inch: 'in' };
  const objects = new Map<string, ObjDef>();
  const objRe = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(xml))) {
    const id = attr(m[1], 'id');
    if (!id) continue;
    const body = m[2];
    const def: ObjDef = { verts: null, tris: null, components: [] };
    const vRe = /<(?:\w+:)?vertex\b([^>]*)\/?>/g;
    const vs: number[] = [];
    let v: RegExpExecArray | null;
    while ((v = vRe.exec(body))) vs.push(+(attr(v[1], 'x') ?? 0), +(attr(v[1], 'y') ?? 0), +(attr(v[1], 'z') ?? 0));
    const tRe = /<(?:\w+:)?triangle\b([^>]*)\/?>/g;
    const ts: number[] = [];
    while ((v = tRe.exec(body))) ts.push(+(attr(v[1], 'v1') ?? 0), +(attr(v[1], 'v2') ?? 0), +(attr(v[1], 'v3') ?? 0));
    if (vs.length) {
      def.verts = new Float64Array(vs);
      def.tris = new Uint32Array(ts);
    }
    const cRe = /<(?:\w+:)?component\b([^>]*)\/?>/g;
    while ((v = cRe.exec(body))) {
      const oid = attr(v[1], 'objectid');
      if (oid) def.components.push({ objectId: oid, transform: parseTransform(attr(v[1], 'transform')), path: attr(v[1], 'p:path') });
    }
    objects.set(id, def);
  }
  const items: { objectId: string; transform: Mat; path?: string }[] = [];
  const buildBody = /<(?:\w+:)?build\b[^>]*>([\s\S]*?)<\/(?:\w+:)?build>/.exec(xml)?.[1] ?? '';
  const iRe = /<(?:\w+:)?item\b([^>]*)\/?>/g;
  while ((m = iRe.exec(buildBody))) {
    const oid = attr(m[1], 'objectid');
    if (oid) items.push({ objectId: oid, transform: parseTransform(attr(m[1], 'transform')), path: attr(m[1], 'p:path') });
  }
  return { unit: unitMap[unitRaw] ?? null, unitRaw, objects, items };
}

export function parse3mf(buf: ArrayBuffer): ParsedMesh {
  const files = unzipSync(new Uint8Array(buf));
  const warnings: string[] = [];
  const modelPaths = Object.keys(files).filter((p) => p.toLowerCase().endsWith('.model'));
  if (!modelPaths.length) throw new Error('3MF archive has no model part.');
  const root = modelPaths.find((p) => /^\/?3d\/3dmodel\.model$/i.test(p)) ?? modelPaths[0];
  const docs = new Map<string, ReturnType<typeof parseModelXml>>();
  const norm = (p: string) => p.replace(/^\//, '').toLowerCase();
  for (const p of modelPaths) docs.set(norm(p), parseModelXml(strFromU8(files[p])));
  const rootDoc = docs.get(norm(root))!;
  if (rootDoc.unit === null) warnings.push(`Unsupported 3MF unit "${rootDoc.unitRaw}"; assuming millimetres.`);

  const out: number[] = [];
  const emit = (docKey: string, objectId: string, t: Mat, depth: number) => {
    if (depth > 16) return;
    const doc = docs.get(docKey);
    const obj = doc?.objects.get(objectId);
    if (!obj) return;
    if (obj.verts && obj.tris) {
      const V = obj.verts;
      for (const tri of obj.tris) {
        const vi = tri * 3;
        const x = V[vi],
          y = V[vi + 1],
          z = V[vi + 2];
        out.push(x * t[0] + y * t[3] + z * t[6] + t[9], x * t[1] + y * t[4] + z * t[7] + t[10], x * t[2] + y * t[5] + z * t[8] + t[11]);
      }
    }
    for (const c of obj.components) emit(c.path ? norm(c.path) : docKey, c.objectId, mul(c.transform, t), depth + 1);
  };
  const rootKey = norm(root);
  const items = rootDoc.items.length ? rootDoc.items : [...rootDoc.objects.keys()].map((id) => ({ objectId: id, transform: IDENT, path: undefined }));
  for (const it of items) emit(it.path ? norm(it.path) : rootKey, it.objectId, it.transform, 0);
  if (!out.length) throw new Error('3MF contains no printable mesh.');
  return { positions: new Float32Array(out), unit: rootDoc.unit ?? 'mm', warnings };
}
