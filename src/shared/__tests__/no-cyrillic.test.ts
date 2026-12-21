import fs from 'fs'
import path from 'path'

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' ? [] : walk(p)
    return /\.(tsx?|html)$/.test(e.name) ? [p] : []
  })
}

describe('UI strings', () => {
  it('should not contain Cyrillic look-alike characters', () => {
    const root = path.join(__dirname, '../..')
    const offenders = walk(root)
      .filter((f) => /[\u0400-\u04FF]/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f))
    expect(offenders).toEqual([])
  })
})
