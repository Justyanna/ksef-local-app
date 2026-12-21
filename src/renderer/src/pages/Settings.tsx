import { useState, useEffect, useCallback } from 'react'
import type { AppSettings, KsefEnvironment, InvoiceSubjectType, PollingStatus, Theme } from '@shared/types'

export default function Settings(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings>({
    nip: '',
    ksefToken: '',
    environment: 'test',
    pollingIntervalMinutes: 5,
    subjectType: 'subject2',
    lastCheckedAt: null,
    syncFromDate: null,
    autoCleanup: false,
    autoCleanupIncludeUnpaid: false
  })
  const [status, setStatus] = useState<PollingStatus>({
    running: false,
    isSyncing: false,
    lastPollAt: null,
    lastError: null
  })
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  const refreshStatus = useCallback(async () => {
    const s = await window.ksefAPI.polling.getStatus()
    setStatus(s)
  }, [])

  useEffect(() => {
    window.ksefAPI.settings.get().then(setSettings)
    refreshStatus()
  }, [refreshStatus])

  const handleSave = async (): Promise<void> => {
    setSaveError(null)
    setSyncError(null)
    setSaved(false)
    try {
      const result = await window.ksefAPI.settings.save(settings)
      if (result.error) {
        setSyncError(result.error)
      } else {
        setSaved(true)
        setTimeout(() => setSaved(false), 4000)
      }
      await refreshStatus()
      // Reload settings (lastCheckedAt updated)
      window.ksefAPI.settings.get().then(setSettings)
    } catch (err) {
      setSaveError(String(err))
    }
  }

  const handleSyncNow = async (): Promise<void> => {
    setSyncError(null)
    setStatus((s) => ({ ...s, isSyncing: true }))
    try {
      const result = await window.ksefAPI.polling.syncNow()
      if (result.error) {
        setSyncError(result.error)
      }
      await refreshStatus()
      window.ksefAPI.settings.get().then(setSettings)
    } catch (err) {
      setSyncError(String(err))
      setStatus((s) => ({ ...s, isSyncing: false }))
    }
  }

  const [clearMessage, setClearMessage] = useState<string | null>(null)
  const [theme, setThemeState] = useState<Theme>('system')

  useEffect(() => {
    window.ksefAPI.theme.get().then(setThemeState)
  }, [])

  const changeTheme = async (next: Theme): Promise<void> => {
    setThemeState(await window.ksefAPI.theme.set(next))
  }

  const handleClearAll = async (): Promise<void> => {
    setClearMessage(null)
    const count = await window.ksefAPI.invoices.count()
    if (count === 0) {
      setClearMessage('Brak faktur do usunięcia.')
      return
    }
    const ok = window.confirm(
      `Usunąć wszystkie faktury z aplikacji (${count})?\n\n` +
        'Tej operacji nie można cofnąć. Usunięte faktury nie zostaną pobrane ponownie ' +
        '(w KSeF pozostają bez zmian).'
    )
    if (!ok) return
    const removed = await window.ksefAPI.invoices.clearAll()
    setClearMessage(`Usunięto ${removed} faktur.`)
  }

  const today = new Date().toISOString().slice(0, 10)

  const togglePolling = async (): Promise<void> => {
    if (status.running) {
      await window.ksefAPI.polling.stop()
    } else {
      await window.ksefAPI.polling.start()
    }
    await refreshStatus()
  }

  return (
    <div>
      <div className="page-header">
        <h1>Ustawienia</h1>
      </div>

      {/* Status bar */}
      <div className="status-bar">
        <div className={`status-dot ${status.running ? 'running' : 'stopped'}`} />
        <span>Polling: {status.isSyncing ? 'synchronizuje…' : status.running ? 'aktywny' : 'zatrzymany'}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
          <button
            className="btn btn-primary"
            style={{ padding: '6px 14px', fontSize: '13px' }}
            onClick={handleSyncNow}
            disabled={status.isSyncing}
          >
            {status.isSyncing ? 'Synchronizuję…' : '↻ Synchronizuj teraz'}
          </button>
          <button
            className={`btn ${status.running ? 'btn-secondary' : 'btn-primary'}`}
            style={{ padding: '6px 12px', fontSize: '13px' }}
            onClick={togglePolling}
          >
            {status.running ? 'Zatrzymaj' : 'Uruchom'}
          </button>
        </div>
      </div>

      {/* Last poll info */}
      {status.lastPollAt && !status.lastError && (
        <div className="alert alert-success" style={{ marginTop: '8px' }}>
          Ostatnia synchronizacja: {new Date(status.lastPollAt).toLocaleString('pl-PL')}
        </div>
      )}

      {/* Sync/save errors */}
      {syncError && (
        <div className="alert alert-error" style={{ marginTop: '8px' }}>
          <strong>Synchronizacja nie powiodła się:</strong> {syncError}
        </div>
      )}
      {saveError && (
        <div className="alert alert-error" style={{ marginTop: '8px' }}>
          {saveError}
        </div>
      )}
      {saved && !syncError && (
        <div className="alert alert-success" style={{ marginTop: '8px' }}>
          Ustawienia zapisane. Synchronizacja zakończona.
        </div>
      )}

      {/* Form */}
      <div className="settings-form">
        <div className="form-group">
          <label>NIP firmy</label>
          <input
            type="text"
            value={settings.nip}
            onChange={(e) => setSettings({ ...settings, nip: e.target.value })}
            placeholder="1234567890"
            maxLength={10}
          />
        </div>

        <div className="form-group">
          <label>Token KSeF</label>
          <input
            type="password"
            value={settings.ksefToken}
            onChange={(e) => setSettings({ ...settings, ksefToken: e.target.value })}
            placeholder="Wklej token z panelu KSeF"
            autoComplete="off"
          />
        </div>

        <div className="form-group">
          <label>Środowisko</label>
          <select
            value={settings.environment}
            onChange={(e) => setSettings({ ...settings, environment: e.target.value as KsefEnvironment })}
          >
            <option value="test">Testowe (api-test.ksef.mf.gov.pl)</option>
            <option value="prod">Produkcyjne (api.ksef.mf.gov.pl)</option>
          </select>
        </div>

        <div className="form-group">
          <label>Typ faktur do pobierania</label>
          <select
            value={settings.subjectType}
            onChange={(e) => setSettings({ ...settings, subjectType: e.target.value as InvoiceSubjectType })}
          >
            <option value="subject2">Kosztowe (otrzymane)</option>
            <option value="subject1">Sprzedażowe (wystawione)</option>
            <option value="both">Wszystkie</option>
          </select>
        </div>

        <div className="form-group">
          <label>
            Częstotliwość sprawdzania
            <span className="range-label">{settings.pollingIntervalMinutes} min</span>
          </label>
          <input
            type="range"
            min={1}
            max={60}
            step={1}
            value={settings.pollingIntervalMinutes}
            onChange={(e) =>
              setSettings({ ...settings, pollingIntervalMinutes: Number(e.target.value) })
            }
          />
        </div>

        <div className="form-group">
          <label>Pobieraj faktury od dnia</label>
          <input
            type="date"
            value={settings.syncFromDate ?? ''}
            max={today}
            onChange={(e) => setSettings({ ...settings, syncFromDate: e.target.value || null })}
          />
          <p className="form-hint">
            Puste = ostatnie 30 dni. Po zmianie daty następna synchronizacja pobierze faktury od tego dnia
            (faktury usunięte z aplikacji nie wrócą).
          </p>
        </div>

        <div className="form-group">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={settings.autoCleanup}
              onChange={(e) => setSettings({ ...settings, autoCleanup: e.target.checked })}
            />
            Automatycznie czyść co miesiąc
          </label>
          <p className="form-hint">
            Raz w miesiącu usuwa z aplikacji {settings.autoCleanupIncludeUnpaid ? 'wszystkie' : 'opłacone'} faktury
            pobrane ponad miesiąc temu.{' '}
            {settings.autoCleanupIncludeUnpaid ? 'Także nieopłacone.' : 'Nieopłacone zostają.'} Usunięte faktury nie
            są pobierane ponownie (w KSeF pozostają).
          </p>
          <label className={`checkbox-label sub-option${settings.autoCleanup ? '' : ' disabled'}`}>
            <input
              type="checkbox"
              checked={settings.autoCleanupIncludeUnpaid}
              disabled={!settings.autoCleanup}
              onChange={(e) => setSettings({ ...settings, autoCleanupIncludeUnpaid: e.target.checked })}
            />
            Usuwaj także nieopłacone
          </label>
        </div>

        {settings.lastCheckedAt && (
          <div className="form-group">
            <label>Ostatnie sprawdzenie</label>
            <input
              type="text"
              value={new Date(settings.lastCheckedAt).toLocaleString('pl-PL')}
              readOnly
              style={{ background: 'var(--surface-2)', color: 'var(--muted)' }}
            />
          </div>
        )}

        <div className="form-actions">
          <button className="btn btn-primary" onClick={handleSave} disabled={status.isSyncing}>
            {status.isSyncing ? 'Zapisuję i synchronizuję…' : 'Zapisz i synchronizuj'}
          </button>
        </div>
      </div>

      <div className="settings-form appearance">
        <h2 className="card-title">Wygląd</h2>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label htmlFor="theme-select">Motyw</label>
          <select id="theme-select" value={theme} onChange={(e) => changeTheme(e.target.value as Theme)}>
            <option value="system">Systemowy (jak w macOS)</option>
            <option value="light">Jasny</option>
            <option value="dark">Ciemny</option>
          </select>
          <p className="form-hint">Zmiana działa od razu, bez zapisywania ustawień.</p>
        </div>
      </div>

      <div className="settings-form danger-zone">
        <h2 className="card-title">Czyszczenie</h2>
        <p className="form-hint">
          Usuwa wszystkie faktury zapisane w aplikacji. Faktury w KSeF pozostają bez zmian, ale aplikacja
          nie pobierze ich ponownie.
        </p>
        {clearMessage && <div className="alert alert-success" style={{ marginTop: '12px' }}>{clearMessage}</div>}
        <div className="form-actions">
          <button className="btn btn-danger" onClick={handleClearAll} disabled={status.isSyncing}>
            Wyczyść wszystkie faktury
          </button>
        </div>
      </div>
    </div>
  )
}
