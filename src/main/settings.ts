import { safeStorage } from 'electron'
import Store from 'electron-store'
import { THEMES } from '@shared/types'
import type { AppSettings, KsefEnvironment, InvoiceSubjectType, Theme } from '@shared/types'

interface StoredSettings {
  nip: string
  encryptedKsefToken: string // Buffer serialized to hex
  environment: KsefEnvironment
  pollingIntervalMinutes: number
  subjectType: InvoiceSubjectType
  lastCheckedAt: string | null
  syncFromDate: string | null
  autoCleanup: boolean
  autoCleanupIncludeUnpaid: boolean
  lastCleanupAt: string | null
  theme: Theme
  // Not in DEFAULTS on purpose: absent means the install predates the current sync logic
  syncSchemaVersion?: number
}

// Bump when the sync window logic changes so lastCheckedAt is reset once.
// v2: query by PermanentStorage date (v1 used Issue date and could skip invoices)
const SYNC_SCHEMA_VERSION = 2

const DEFAULTS: StoredSettings = {
  nip: '',
  encryptedKsefToken: '',
  environment: 'test',
  pollingIntervalMinutes: 5,
  subjectType: 'subject2',
  lastCheckedAt: null,
  syncFromDate: null,
  autoCleanup: false,
  autoCleanupIncludeUnpaid: false,
  lastCleanupAt: null,
  theme: 'system'
}

export class SettingsStore {
  private store: Store<StoredSettings>

  constructor() {
    this.store = new Store<StoredSettings>({
      name: 'settings',
      defaults: DEFAULTS
    })
    this.migrateSyncWindow()
  }

  private migrateSyncWindow(): void {
    const version = (this.store.get('syncSchemaVersion') as number | undefined) ?? 0
    if (version < SYNC_SCHEMA_VERSION) {
      // Re-scan the default window (last 30 days) on next sync
      this.store.set('lastCheckedAt', null)
      this.store.set('syncSchemaVersion', SYNC_SCHEMA_VERSION)
    }
  }

  getSettings(): AppSettings {
    const raw = this.store.store as StoredSettings
    return {
      nip: raw.nip ?? '',
      ksefToken: this.decryptToken(raw.encryptedKsefToken ?? ''),
      environment: raw.environment ?? 'test',
      pollingIntervalMinutes: raw.pollingIntervalMinutes ?? 5,
      subjectType: raw.subjectType ?? 'subject2',
      lastCheckedAt: raw.lastCheckedAt ?? null,
      syncFromDate: raw.syncFromDate ?? null,
      autoCleanup: raw.autoCleanup ?? false,
      autoCleanupIncludeUnpaid: raw.autoCleanupIncludeUnpaid ?? false
    }
  }

  saveSettings(settings: AppSettings): void {
    this.store.set('nip', settings.nip)
    this.store.set('encryptedKsefToken', this.encryptToken(settings.ksefToken))
    this.store.set('environment', settings.environment)
    this.store.set('pollingIntervalMinutes', settings.pollingIntervalMinutes)
    this.store.set('subjectType', settings.subjectType)
    if (settings.lastCheckedAt !== undefined) {
      this.store.set('lastCheckedAt', settings.lastCheckedAt)
    }
    this.store.set('autoCleanup', settings.autoCleanup ?? false)
    this.store.set('autoCleanupIncludeUnpaid', settings.autoCleanupIncludeUnpaid ?? false)
    const previousFrom = (this.store.get('syncFromDate') as string | null | undefined) ?? null
    const nextFrom = settings.syncFromDate || null
    if (nextFrom !== previousFrom) {
      this.store.set('syncFromDate', nextFrom)
      // New start date → next sync starts again from that date
      this.store.set('lastCheckedAt', null)
    }
  }

  saveLastCheckedAt(iso: string | null): void {
    this.store.set('lastCheckedAt', iso)
  }

  /** Appearance is stored apart from saveSettings, so saving the form never resets it */
  getTheme(): Theme {
    const t = this.store.get('theme') as Theme | undefined
    return t && THEMES.includes(t) ? t : 'system'
  }

  setTheme(theme: Theme): Theme {
    const valid: Theme = THEMES.includes(theme) ? theme : 'system'
    this.store.set('theme', valid)
    return valid
  }

  getLastCleanupAt(): string | null {
    return (this.store.get('lastCleanupAt') as string | null | undefined) ?? null
  }

  saveLastCleanupAt(iso: string): void {
    this.store.set('lastCleanupAt', iso)
  }

  private encryptToken(token: string): string {
    if (!token) return ''
    if (!safeStorage.isEncryptionAvailable()) return token
    return safeStorage.encryptString(token).toString('hex')
  }

  private decryptToken(encrypted: string): string {
    if (!encrypted) return ''
    if (!safeStorage.isEncryptionAvailable()) return encrypted
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, 'hex'))
    } catch {
      return ''
    }
  }
}
