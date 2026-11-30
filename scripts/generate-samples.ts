// Regenerates the files in samples/. Run with: npm run samples
import { mkdirSync, writeFileSync } from 'node:fs';
import { asciiStl, binaryStl, makeBox, makeCylinder, makeSphere, makeTee } from '../src/test/shapes.ts';

const dir = new URL('../samples/', import.meta.url);
mkdirSync(dir, { recursive: true });
const write = (name: string, data: Uint8Array | string) => {
  writeFileSync(new URL(name, dir), data);
  console.warn(`wrote samples/${name}`);
};

write('cube-20mm.stl', binaryStl(makeBox(20, 20, 20), 'cube 20 mm, volume 8000 mm3'));
write('cube-20mm-ascii.stl', asciiStl(makeBox(20, 20, 20), 'cube_20mm'));
write('sphere-r15mm.stl', binaryStl(makeSphere(15, 64, 32), 'sphere r 15 mm, 64x32 segments'));
write('cylinder-r10-h30mm.stl', binaryStl(makeCylinder(10, 30, 128), 'cylinder r 10 h 30 mm, 128 segments'));
write('tee-overhang.stl', binaryStl(makeTee(), 'solid tee with two overhangs (binary despite this header)'));
// 2 x 1 x 0.5 inch block, written in inches (STL has no units) to exercise unit detection
write('block-2x1x0.5in.stl', binaryStl(makeBox(2, 1, 0.5), 'block 2 x 1 x 0.5 inch'));
