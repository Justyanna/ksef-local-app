import axios, { AxiosInstance } from 'axios'
import * as crypto from 'crypto'
import type { AuthChallenge, AuthTokens, KsefEnvironment } from '@shared/types'

const BASE_URLS: Record<KsefEnvironment, string> = {
  test: 'https://api-test.ksef.mf.gov.pl/api/v2',
  prod: 'https://api.ksef.mf.gov.pl/api/v2'
}

const POLL_INTERVAL_MS = 2000
const POLL_MAX_ATTEMPTS = 30
// Refresh token 60s before expiry
const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60_000

export class AuthSession {
  private http: AxiosInstance
  private tokens: AuthTokens | null = null

  private ksefToken: string
  private nip: string

  constructor(ksefToken: string, nip: string, environment: KsefEnvironment) {
    // Pasted tokens often carry spaces/newlines, which KSeF rejects as invalid encoding (450)
    this.ksefToken = ksefToken.trim()
    this.nip = nip.trim()
    this.http = axios.create({ baseURL: BASE_URLS[environment] })
  }

  async authenticate(): Promise<AuthTokens> {
    const challenge = await this.getChallenge()
    const encryptedToken = await this.encryptToken(challenge)
    const { authenticationToken, referenceNumber } = await this.submitKsefToken(challenge, encryptedToken)
    await this.pollUntilReady(referenceNumber, authenticationToken)
    const tokens = await this.redeemToken(authenticationToken)
    this.tokens = tokens
    return tokens
  }

  async getValidAccessToken(): Promise<string> {
    if (!this.tokens) {
      await this.authenticate()
      return this.tokens!.accessToken
    }

    const now = Date.now()
    if (now >= this.tokens.accessTokenExpiresAt - ACCESS_TOKEN_REFRESH_BUFFER_MS) {
      await this.refreshAccessToken()
    }

    return this.tokens!.accessToken
  }

  /** Exposed for testing only */
  expireAccessTokenForTest(): void {
    if (this.tokens) {
      this.tokens.accessTokenExpiresAt = Date.now() - 1
    }
  }

  private async getChallenge(): Promise<AuthChallenge> {
    const res = await this.http.post<{
      challenge: string
      timestamp: string   // ISO 8601 date string from KSeF API
      timestampMs?: number // numeric ms — present in KSeF API v2 responses
    }>('/auth/challenge')
    // Prefer the explicit timestampMs field; fall back to converting the ISO timestamp string
    const timestampMs = res.data.timestampMs ?? new Date(res.data.timestamp).getTime()
    return { challenge: res.data.challenge, timestampMs }
  }

  private async encryptToken(challenge: AuthChallenge): Promise<string> {
    const publicKey = await this.fetchPublicKey()
    const plaintext = Buffer.from(`${this.ksefToken}|${challenge.timestampMs}`, 'utf8')
    const encrypted = crypto.publicEncrypt(
      {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256'
      },
      plaintext
    )
    return encrypted.toString('base64')
  }

  private async fetchPublicKey(): Promise<crypto.KeyObject> {
    const res = await this.http.get<Array<{ certificate: string; usage: string[] }>>(
      '/security/public-key-certificates'
    )
    const certEntry = res.data.find((c) => c.usage.includes('KsefTokenEncryption'))
    if (!certEntry) throw new Error('Nie znaleziono certyfikatu KsefTokenEncryption')

    const certData = certEntry.certificate
    const derBuffer = Buffer.from(certData, 'base64')

    // 1. DER X.509 certificate — format returned by KSeF API v2
    try {
      return new crypto.X509Certificate(derBuffer).publicKey
    } catch {
      // not a valid DER X.509 cert
    }

    // 2. PEM-wrapped certificate (belt-and-suspenders for unusual encodings)
    try {
      const pem = `-----BEGIN CERTIFICATE-----\n${certData}\n-----END CERTIFICATE-----`
      return new crypto.X509Certificate(pem).publicKey
    } catch {
      // not PEM-able either
    }

    // 3. Fallback: raw SPKI DER (original behaviour)
    return crypto.createPublicKey({ key: derBuffer, format: 'der', type: 'spki' })
  }

  private async submitKsefToken(
    challenge: AuthChallenge,
    encryptedToken: string
  ): Promise<{ authenticationToken: string; referenceNumber: string }> {
    const res = await this.http.post<{
      authenticationToken: { token: string }
      referenceNumber: string
    }>('/auth/ksef-token', {
      challenge: challenge.challenge,
      contextIdentifier: { type: 'Nip', value: this.nip },
      encryptedToken
    })
    return {
      authenticationToken: res.data.authenticationToken.token,
      referenceNumber: res.data.referenceNumber
    }
  }

  private async pollUntilReady(referenceNumber: string, authToken: string): Promise<void> {
    for (let attempt = 0; attempt < POLL_MAX_ATTEMPTS; attempt++) {
      // KSeF API v2: { status: { code, description, details? } }
      const res = await this.http.get<{ status?: AuthOperationStatus }>(`/auth/${referenceNumber}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      })
      const status = res.data.status
      const code = status?.code
      if (code === 200) return
      if (typeof code === 'number' && code >= 400) {
        const details = status?.details?.length ? `: ${status.details.join('; ')}` : ''
        throw new Error(`${status?.description ?? 'Błąd uwierzytelniania'} (kod ${code})${details}`)
      }
      await sleep(POLL_INTERVAL_MS)
    }
    throw new Error('Timeout oczekiwania na potwierdzenie uwierzytelnienia')
  }

  private async redeemToken(authToken: string): Promise<AuthTokens> {
    // KSeF API v2: { accessToken: { token, validUntil }, refreshToken: { token, validUntil } }
    const res = await this.http.post<TokenPairResponse>(
      '/auth/token/redeem',
      {},
      { headers: { Authorization: `Bearer ${authToken}` } }
    )
    const access = requireToken(res.data.accessToken, 'accessToken')
    const refresh = requireToken(res.data.refreshToken, 'refreshToken')
    return this.buildTokens(access, refresh)
  }

  private async refreshAccessToken(): Promise<void> {
    const current = this.tokens!
    const res = await this.http.post<Partial<TokenPairResponse>>(
      '/auth/token/refresh',
      {},
      { headers: { Authorization: `Bearer ${current.refreshToken}` } }
    )
    const access = requireToken(res.data.accessToken, 'accessToken')
    // Refresh usually returns only a new accessToken — keep the existing refreshToken then
    const refresh: TokenInfo = res.data.refreshToken?.token
      ? res.data.refreshToken
      : {
          token: current.refreshToken,
          validUntil: new Date(current.refreshTokenExpiresAt).toISOString()
        }
    this.tokens = this.buildTokens(access, refresh)
  }

  private buildTokens(access: TokenInfo, refresh: TokenInfo): AuthTokens {
    return {
      accessToken: access.token,
      refreshToken: refresh.token,
      accessTokenExpiresAt:
        parseDate(access.validUntil) ?? getJwtExpiry(access.token) ?? Date.now() + 15 * 60 * 1000,
      refreshTokenExpiresAt:
        parseDate(refresh.validUntil) ??
        getJwtExpiry(refresh.token) ??
        Date.now() + 7 * 24 * 60 * 60 * 1000
    }
  }
}

interface AuthOperationStatus {
  code: number
  description?: string
  details?: string[]
}

interface TokenInfo {
  token: string
  validUntil?: string
}

interface TokenPairResponse {
  accessToken: TokenInfo
  refreshToken: TokenInfo
}

function requireToken(value: unknown, name: string): TokenInfo {
  const info = value as Partial<TokenInfo> | undefined
  if (!info || typeof info.token !== 'string' || info.token.length === 0) {
    throw new Error(`Nieoczekiwana odpowiedź KSeF: brak ${name}.token`)
  }
  return { token: info.token, validUntil: info.validUntil }
}

function parseDate(iso: string | undefined): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

function getJwtExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'))
    return payload.exp ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
