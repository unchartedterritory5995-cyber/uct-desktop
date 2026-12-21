// The unread-alert badge on the taskbar button (0.1.22; phone parity: the iPhone app's icon badge, owner decision D4).
// Windows has no badge count API for a desktop app, so the count is drawn into a small overlay icon
// (BrowserWindow.setOverlayIcon): a red disc with the number in white, '9+' above nine. Pure and free of Electron, so
// every pixel rule is unit-tested; index.ts turns the bitmap into a nativeImage.

export const BADGE_SIZE = 32 // drawn at 2x: Windows shows overlays at 16 px (more at a higher display scale)

/** '' (no badge), '1'..'9', or '9+'. */
export function badgeLabel(count: number): string {
  const n = Number.isFinite(count) ? Math.floor(count) : 0
  if (n <= 0) return ''
  return n > 9 ? '9+' : String(n)
}

/** Words for screen readers and the tray tooltip. */
export function badgeDescription(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  return n === 0 ? '' : n === 1 ? '1 unread alert' : `${n} unread alerts`
}

// 5x7 glyphs, one row per string, '#' = ink.
const GLYPHS: Record<string, string[]> = {
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
}

const RED = [0x4d, 0x48, 0xe5] // B, G, R of #E5484D
const WHITE = [0xff, 0xff, 0xff]

/**
 * The overlay as raw BGRA pixels (nativeImage.createFromBitmap's format), `size` x `size`, or null for no badge.
 * A disc filling the square, the label centred in white: one digit at scale 3, two glyphs ('9+') at scale 2.
 */
export function badgeBitmap(count: number, size: number = BADGE_SIZE): { width: number; height: number; data: Uint8Array } | null {
  const label = badgeLabel(count)
  if (!label) return null
  const data = new Uint8Array(size * size * 4) // transparent
  const c = (size - 1) / 2
  const r = size / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c)
      if (d > r) continue
      const a = d > r - 1 ? Math.round((r - d) * 255) : 255 // one pixel of edge smoothing
      const i = (y * size + x) * 4
      data[i] = RED[0]
      data[i + 1] = RED[1]
      data[i + 2] = RED[2]
      data[i + 3] = a
    }
  }
  const scale = label.length === 1 ? Math.max(1, Math.floor(size / 10)) : Math.max(1, Math.floor(size / 15))
  const gap = scale
  const w = label.length * 5 * scale + (label.length - 1) * gap
  const h = 7 * scale
  let ox = Math.round((size - w) / 2)
  const oy = Math.round((size - h) / 2)
  for (const ch of label) {
    const g = GLYPHS[ch]
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (g[gy][gx] !== '#') continue
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const x = ox + gx * scale + sx
            const y = oy + gy * scale + sy
            if (x < 0 || y < 0 || x >= size || y >= size) continue
            const i = (y * size + x) * 4
            data[i] = WHITE[0]
            data[i + 1] = WHITE[1]
            data[i + 2] = WHITE[2]
            data[i + 3] = 255
          }
        }
      }
    }
    ox += 5 * scale + gap
  }
  return { width: size, height: size, data }
}
