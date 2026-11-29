import { EXAMPLES } from './projects';
import type { Project } from '../model';

const HEX = import.meta.glob(['./*.hex', './*.esp32'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SRC = import.meta.glob('../../firmware/*.ino', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export const EXAMPLE_LIST = EXAMPLES.map(e => ({ id: e.id, title: e.title, blurb: e.blurb }));
export function loadExample(id: string): Project {
  const ex = EXAMPLES.find(e => e.id === id)!;
  return ex.make(SRC[`../../firmware/${id}.ino`] ?? '', HEX[`./${id}.hex`] ?? HEX[`./${id}.esp32`] ?? '');
}
