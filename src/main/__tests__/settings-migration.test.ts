import { SettingsStore } from '../settings'

const backing: Record<string, unknown> = {}

jest.mock('electron-store', () => {
  return jest.fn().mockImplementation(() => ({
    get: jest.fn((key: string, def?: unknown) => (key in backing ? backing[key] : def)),
    set: jest.fn((key: string, val: unknown) => { backing[key] = val }),
    get store() { return backing }
  }))
})

describe('SettingsStore — sync window migration', () => {
  beforeEach(() => {
    for (const k of Object.keys(backing)) delete backing[k]
  })

  it('should reset lastCheckedAt once for installs that synced with the old (Issue-date) logic', () => {
    backing.lastCheckedAt = '2026-12-17T10:00:00.000Z'
    const store = new SettingsStore()
    expect(store.getSettings().lastCheckedAt).toBeNull()
  })

  it('should not reset lastCheckedAt again after migration', () => {
    backing.lastCheckedAt = '2026-12-17T10:00:00.000Z'
    new SettingsStore()
    backing.lastCheckedAt = '2026-12-17T12:00:00.000Z'
    const store = new SettingsStore()
    expect(store.getSettings().lastCheckedAt).toBe('2026-12-17T12:00:00.000Z')
  })
})

describe('SettingsStore — sync start date and cleanup', () => {
  beforeEach(() => {
    for (const k of Object.keys(backing)) delete backing[k]
  })

  const base = {
    nip: '1234567890', ksefToken: '', environment: 'test' as const, pollingIntervalMinutes: 5,
    subjectType: 'subject2' as const, autoCleanup: false, autoCleanupIncludeUnpaid: false
  }

  it('should reset lastCheckedAt when the start date changes', () => {
    const store = new SettingsStore()
    store.saveLastCheckedAt('2026-12-17T10:00:00.000Z')
    store.saveSettings({ ...base, syncFromDate: '2026-06-01', lastCheckedAt: '2026-12-17T10:00:00.000Z' })
    expect(store.getSettings().syncFromDate).toBe('2026-06-01')
    expect(store.getSettings().lastCheckedAt).toBeNull()
  })

  it('should keep lastCheckedAt when the start date is unchanged', () => {
    const store = new SettingsStore()
    store.saveSettings({ ...base, syncFromDate: '2026-06-01', lastCheckedAt: null })
    store.saveLastCheckedAt('2026-12-17T10:00:00.000Z')
    store.saveSettings({ ...base, syncFromDate: '2026-06-01', lastCheckedAt: '2026-12-17T10:00:00.000Z' })
    expect(store.getSettings().lastCheckedAt).toBe('2026-12-17T10:00:00.000Z')
  })

  it('should persist autoCleanup and lastCleanupAt', () => {
    const store = new SettingsStore()
    store.saveSettings({ ...base, syncFromDate: null, autoCleanup: true, lastCheckedAt: null })
    store.saveLastCleanupAt('2026-12-01T00:00:00.000Z')
    expect(store.getSettings().autoCleanup).toBe(true)
    expect(store.getSettings().autoCleanupIncludeUnpaid).toBe(false)
    store.saveSettings({ ...base, syncFromDate: null, autoCleanup: true, autoCleanupIncludeUnpaid: true, lastCheckedAt: null })
    expect(store.getSettings().autoCleanupIncludeUnpaid).toBe(true)
    expect(store.getLastCleanupAt()).toBe('2026-12-01T00:00:00.000Z')
  })
})

describe('SettingsStore — theme', () => {
  beforeEach(() => {
    for (const k of Object.keys(backing)) delete backing[k]
  })

  it('defaults to system theme', () => {
    expect(new SettingsStore().getTheme()).toBe('system')
  })

  it('persists a valid theme and rejects invalid values', () => {
    const store = new SettingsStore()
    store.setTheme('dark')
    expect(store.getTheme()).toBe('dark')
    store.setTheme('neon' as never)
    expect(store.getTheme()).toBe('system')
  })

  it('saving the other settings does not reset the theme', () => {
    const store = new SettingsStore()
    store.setTheme('dark')
    store.saveSettings({
      nip: '1234567890', ksefToken: '', environment: 'test', pollingIntervalMinutes: 5,
      subjectType: 'subject2', lastCheckedAt: null, syncFromDate: null,
      autoCleanup: false, autoCleanupIncludeUnpaid: false
    })
    expect(store.getTheme()).toBe('dark')
  })
})
