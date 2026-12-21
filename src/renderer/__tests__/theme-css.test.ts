import fs from 'fs'
import path from 'path'

const CSS = fs.readFileSync(path.join(__dirname, '../src/App.css'), 'utf8')
const COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![\w-])(white|black)(?![\w-])/

/** Extract `:root { ... }` (light) and the `:root` inside `@media (prefers-color-scheme: dark)` */
function rootBlocks(css: string): { light: string; dark: string; rest: string } {
  const darkMedia = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/m.exec(css)
  const light = /(^|\n):root\s*\{([^}]*)\}/m.exec(css)
  let rest = css
  if (darkMedia) rest = rest.replace(darkMedia[0], '')
  if (light) rest = rest.replace(light[0], '')
  return { light: light?.[2] ?? '', dark: darkMedia?.[1] ?? '', rest }
}

function varsDefined(block: string): Set<string> {
  return new Set(Array.from(block.matchAll(/(--[\w-]+)\s*:/g), (m) => m[1]))
}

describe('App.css theming', () => {
  const { light, dark, rest } = rootBlocks(CSS)

  it('defines light and dark variable blocks', () => {
    expect(light.length).toBeGreaterThan(0)
    expect(dark.length).toBeGreaterThan(0)
  })

  it('every used variable is defined in the light :root', () => {
    const defined = varsDefined(light)
    const used = new Set(Array.from(CSS.matchAll(/var\((--[\w-]+)/g), (m) => m[1]))
    expect([...used].filter((v) => !defined.has(v))).toEqual([])
  })

  it('every light variable has a dark override', () => {
    const d = varsDefined(dark)
    expect([...varsDefined(light)].filter((v) => !d.has(v))).toEqual([])
  })

  it('declares color-scheme so native controls follow the theme', () => {
    expect(light).toMatch(/color-scheme:\s*light dark/)
  })

  it('has no raw colors outside the variable blocks', () => {
    const offenders = rest
      .split('\n')
      .map((line, i) => ({ line: line.trim(), i }))
      .filter(({ line }) => COLOR.test(line) && !line.startsWith('/*'))
    expect(offenders.map((o) => o.line)).toEqual([])
  })
})

describe('TSX inline styles', () => {
  function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name)
      return e.isDirectory() ? walk(p) : /\.tsx$/.test(e.name) ? [p] : []
    })
  }

  it('use theme variables instead of raw colors (icon artwork excepted)', () => {
    const root = path.join(__dirname, '../src')
    const offenders = walk(root)
      .filter((f) => !f.endsWith(path.join('components', 'Logo.tsx')))
      .flatMap((f) =>
        fs
          .readFileSync(f, 'utf8')
          .split('\n')
          .filter((l) => COLOR.test(l))
          .map((l) => `${path.relative(root, f)}: ${l.trim()}`)
      )
    expect(offenders).toEqual([])
  })
})
