import * as THREE from 'three';

// One shared offscreen renderer for part thumbnails (used in the parts list and the PDF).
let renderer: THREE.WebGLRenderer | null = null;

export function renderThumbnail(positions: Float32Array, color = '#14b8a6', size = 256): string {
  try {
    if (!renderer) {
      const canvas = document.createElement('canvas');
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(1);
    }
    renderer.setSize(size, size, false);
    const scene = new THREE.Scene();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color, metalness: 0.1, roughness: 0.6 }));
    scene.add(mesh);
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(1, -1.5, 2);
    scene.add(dir);
    const sphere = geom.boundingSphere!;
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, sphere.radius * 20 + 10);
    cam.up.set(0, 0, 1);
    const d = sphere.radius / Math.sin((15 * Math.PI) / 180);
    cam.position.set(sphere.center.x + d * 0.6, sphere.center.y - d * 0.65, sphere.center.z + d * 0.45);
    cam.lookAt(sphere.center);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, cam);
    const url = renderer.domElement.toDataURL('image/png');
    geom.dispose();
    (mesh.material as THREE.Material).dispose();
    return url;
  } catch {
    return '';
  }
}
