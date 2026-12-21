import { SettingsStore } from '../settings'

// New encryption uses Node.js crypto + app.getPath — no safeStorage needed
jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => '/tmp/ksef-test'), getName: jest.fn(() => 'test') }
}))

jest.mock('electron-store', () => {
  return jest.fn().mockImplementation(() => {
    const store: Record<string, unknown> = {}
    return {
      get: jest.fn((key: string, def?: unknown) => (key in store ? store[key] : def)),
      set: jest.fn((key: string, val: unknown) => { store[key] = val }),
      get store() { return store }
    }
  })
})

describe('SettingsStore', () => {
  let settings: SettingsStore

  beforeEach(() => {
    settings = new SettingsStore()
  })

  it('should return defaults when nothing saved', () => {
    const s = settings.getSettings()
    expect(s.environment).toBe('test')
    expect(s.pollingIntervalMinutes).toBe(5)
    expect(s.subjectType).toBe('subject2')
    expect(s.lastCheckedAt).toBeNull()
  })

  it('should round-trip token through save/get (AES-256-GCM)', () => {
    settings.saveSettings({
      nip: '1234567890',
      ksefToken: 'secret-ksef-token',
      environment: 'prod',
      pollingIntervalMinutes: 10,
      subjectType: 'both',
      lastCheckedAt: null,
      syncFromDate: null,
      autoCleanup: false,
      autoCleanupIncludeUnpaid: false
    })

    const retrieved = settings.getSettings()
    expect(retrieved.ksefToken).toBe('secret-ksef-token')
  })

  it('should store token in v2 encrypted format (not plain text)', () => {
    settings.saveSettings({
      nip: '1234567890',
      ksefToken: 'my-token',
      environment: 'test',
      pollingIntervalMinutes: 5,
      subjectType: 'subject2',
      lastCheckedAt: null,
      syncFromDate: null,
      autoCleanup: false,
      autoCleanupIncludeUnpaid: false
    })

    // The raw stored value must start with 'v2:' prefix
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (settings as any)['store'].store as Record<string, unknown>
    expect((raw.encryptedKsefToken as string).startsWith('v2:')).toBe(true)
  })

  it('should return empty string for old safeStorage format (non-v2: prefix)', () => {
    // Simulate old safeStorage hex or plain text value stored without 'v2:' prefix
    const store = settings['store']
    store.set('encryptedKsefToken', 'c7607a5fc16144cea69b5d825c5743f472ad656964fd48d4be6b3d9bab75d2ec')

    const s = settings.getSettings()
    expect(s.ksefToken).toBe('')
  })

  it('should return empty string for tampered/corrupted v2 token', () => {
    const store = settings['store']
    store.set('encryptedKsefToken', 'v2:aabbcc:ddeeff:001122') // wrong auth tag

    const s = settings.getSettings()
    expect(s.ksefToken).toBe('')
  })

  it('should return empty string for v2 token with wrong part count', () => {
    const store = settings['store']
    store.set('encryptedKsefToken', 'v2:only:three')

    const s = settings.getSettings()
    expect(s.ksefToken).toBe('')
  })

  it('should return empty token string when no token saved', () => {
    const s = settings.getSettings()
    expect(s.ksefToken).toBe('')
  })

  it('should save and retrieve lastCheckedAt', () => {
    const iso = '2024-06-15T12:00:00.000Z'
    settings.saveLastCheckedAt(iso)

    const s = settings.getSettings()
    expect(s.lastCheckedAt).toBe(iso)
  })

  it('should handle empty token string without crashing', () => {
    settings.saveSettings({
      nip: '1234567890',
      ksefToken: '',
      environment: 'test',
      pollingIntervalMinutes: 5,
      subjectType: 'subject2',
      lastCheckedAt: null,
      syncFromDate: null,
      autoCleanup: false,
      autoCleanupIncludeUnpaid: false
    })

    const s = settings.getSettings()
    expect(s.ksefToken).toBe('')
  })
})
