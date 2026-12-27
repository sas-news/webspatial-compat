export const FRAMES = 24

export const SPECIMENS = [
  {
    id: 'pyrite', name: 'Pyrite', formula: 'FeS₂', hardness: 6.5, density: 5.0, system: 'Cubic',
    story: 'Nobody cut these cubes; pyrite grows this way. Struck with steel it throws sparks, and the Greek word for fire gave it its name.',
  },
  {
    id: 'fluorite', name: 'Fluorite', formula: 'CaF₂', hardness: 4, density: 3.2, system: 'Cubic',
    story: 'It splits cleanly in four directions, which leaves an octahedron. Many pieces glow under ultraviolet light: fluorescence is named after them.',
  },
  {
    id: 'amethyst', name: 'Amethyst', formula: 'SiO₂', hardness: 7, density: 2.65, system: 'Trigonal',
    story: 'Quartz with traces of iron, turned violet by natural radiation over a very long time. Heat can turn it yellow.',
  },
  {
    id: 'garnet', name: 'Garnet', formula: 'Fe₃Al₂(SiO₄)₃', hardness: 7.5, density: 4.3, system: 'Cubic',
    story: 'This one is almandine, a ball of twelve rhombs. Crushed garnet is hard enough to be used as sandpaper.',
  },
] as const

export type Specimen = (typeof SPECIMENS)[number]

export const specimen = (id: string | null): Specimen =>
  SPECIMENS.find(entry => entry.id === id) ?? SPECIMENS[0]

const key = (id: string) => `label:${id}`
export function readLabel(id: string): string {
  try { return localStorage.getItem(key(id)) ?? '' } catch { return '' }
}
export function writeLabel(id: string, text: string) {
  try { localStorage.setItem(key(id), text) } catch { /* Storage may be blocked. */ }
}
