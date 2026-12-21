// Sets the Windows .exe icon and version info without Wine (electron-builder's rcedit needs Wine
// when building on macOS/Linux). Runs before the installer is made, so the installer gets this exe.
const fs = require('fs')
const path = require('path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const { load } = require('resedit/cjs')
  const ResEdit = await load()

  const { productFilename, version } = context.packager.appInfo
  const exePath = path.join(context.appOutDir, `${productFilename}.exe`)
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)

  // Replace every icon group Electron ships with our icon
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico')))
  const icons = iconFile.icons.map((i) => i.data)
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)
  for (const g of groups) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, icons)
  }

  // Version info shown in Explorer → Properties → Details
  const [major = 1, minor = 0, patch = 0] = version.split('.').map((n) => parseInt(n, 10) || 0)
  for (const vi of ResEdit.Resource.VersionInfo.fromEntries(res.entries)) {
    for (const lang of vi.getAllLanguagesForStringValues()) {
      vi.setStringValues(lang, {
        FileDescription: 'KSeF Local',
        ProductName: 'KSeF Local',
        InternalName: 'KSeF Local',
        OriginalFilename: `${productFilename}.exe`,
        CompanyName: '',
        LegalCopyright: `Copyright © ${new Date().getFullYear()} KSeF Local`
      })
    }
    vi.setFileVersion(major, minor, patch, 0)
    vi.setProductVersion(major, minor, patch, 0)
    vi.outputToResourceEntries(res.entries)
  }

  res.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`  • afterPack: icon (${groups.length} group(s)) and version info set on ${path.basename(exePath)}`)
}
