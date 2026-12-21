import { AuthSession } from '../auth-session'

const mockAxios = {
  post: jest.fn(),
  get: jest.fn()
}

jest.mock('axios', () => ({
  create: jest.fn(() => mockAxios)
}))

// Minimal valid DER-encoded RSA public key (256 bytes, SPKI format) for testing
// We just need something that won't crash crypto.createPublicKey in the actual code,
// so we mock the entire encryptToken step by mocking crypto instead.
const mockPublicKey = { type: 'public' }

jest.mock('crypto', () => {
  const actual = jest.requireActual<typeof import('crypto')>('crypto')
  return {
    ...actual,
    X509Certificate: jest.fn(() => ({ publicKey: mockPublicKey })),
    createPublicKey: jest.fn(() => mockPublicKey),
    publicEncrypt: jest.fn(() => Buffer.from('encrypted-token'))
  }
})


const FUTURE_ISO = '2099-01-01T00:00:00Z'
/** KSeF 2.0 token shape: { token, validUntil } */
function tok(token: string, validUntil: string = FUTURE_ISO): { token: string; validUntil: string } {
  return { token, validUntil }
}

/** Helper: mock the GET /security/public-key-certificates response */
function mockPublicKeyCerts(): void {
  mockAxios.get.mockResolvedValueOnce({
    data: [
      {
        certificate: Buffer.alloc(32).toString('base64'),
        usage: ['KsefTokenEncryption'],
        certificateId: 'test-cert-id'
      }
    ]
  })
}

describe('encryptToken — timestamp format', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('should use numeric timestampMs in plaintext, not the ISO timestamp string', async () => {
    const session = new AuthSession('my-ksef-token', '1234567890', 'test')

    // Mock challenge with BOTH fields — matching the actual KSeF API v2 response shape.
    // The ISO 'timestamp' string must NOT appear in the RSA plaintext; only the numeric ms value should.
    mockAxios.post.mockResolvedValueOnce({
      data: {
        challenge: 'ch123',
        timestamp: '2026-12-17T12:13:58+00:00', // ISO string — must NOT be used
        timestampMs: 1734436438202               // numeric ms — MUST be used
      }
    })
    mockPublicKeyCerts()
    mockAxios.post.mockResolvedValueOnce({
      data: { authenticationToken: { token: 'at' }, referenceNumber: 'ref' }
    })
    mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })
    mockAxios.post.mockResolvedValueOnce({
      data: { accessToken: tok('jwt-access'), refreshToken: tok('jwt-refresh') }
    })

    await session.authenticate()

    // publicEncrypt(keyObj, plaintext: Buffer) — verify plaintext is {token}|{timestampMs}
    const mockPublicEncrypt = (jest.requireMock('crypto') as { publicEncrypt: jest.Mock }).publicEncrypt
    const plaintextBuf = mockPublicEncrypt.mock.calls[0][1] as Buffer
    const plaintext = plaintextBuf.toString('utf8')

    expect(plaintext).toBe('my-ksef-token|1734436438202')
    expect(plaintext).not.toContain('2026-12-17') // must not use the ISO string
  })
})

describe('encryptToken — input sanitising', () => {
  beforeEach(() => { jest.clearAllMocks() })

  it('should trim whitespace/newlines pasted around the KSeF token and NIP', async () => {
    const session = new AuthSession('  my-ksef-token\n', ' 1234567890 ', 'test')
    mockAxios.post.mockResolvedValueOnce({ data: { challenge: 'ch', timestampMs: 1734436438202 } })
    mockPublicKeyCerts()
    mockAxios.post.mockResolvedValueOnce({ data: { authenticationToken: { token: 'at' }, referenceNumber: 'ref' } })
    mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })
    mockAxios.post.mockResolvedValueOnce({ data: { accessToken: tok('a'), refreshToken: tok('r') } })

    await session.authenticate()

    const mockPublicEncrypt = (jest.requireMock('crypto') as { publicEncrypt: jest.Mock }).publicEncrypt
    expect((mockPublicEncrypt.mock.calls[0][1] as Buffer).toString('utf8')).toBe('my-ksef-token|1734436438202')
    const submitBody = mockAxios.post.mock.calls[1][1]
    expect(submitBody.contextIdentifier.value).toBe('1234567890')
  })
})

describe('fetchPublicKey — certificate format', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should use X509Certificate to extract public key when API returns DER X.509', async () => {
    const session = new AuthSession('tok', '1234567890', 'test')

    // challenge
    mockAxios.post.mockResolvedValueOnce({
      data: { challenge: 'ch', timestamp: 1700000000000 }
    })
    // GET /security/public-key-certificates — fake base64 data, doesn't matter because X509Certificate is mocked
    mockAxios.get.mockResolvedValueOnce({
      data: [{ certificate: Buffer.alloc(32).toString('base64'), usage: ['KsefTokenEncryption'] }]
    })
    // submit ksef-token
    mockAxios.post.mockResolvedValueOnce({
      data: { authenticationToken: { token: 'at' }, referenceNumber: 'ref' }
    })
    // poll
    mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })
    // redeem
    mockAxios.post.mockResolvedValueOnce({
      data: { accessToken: tok('jwt-access'), refreshToken: tok('jwt-refresh') }
    })

    await session.authenticate()

    const { X509Certificate } = jest.requireMock<typeof import('crypto')>('crypto')
    expect(X509Certificate).toHaveBeenCalledTimes(1)
  })
})

describe('AuthSession', () => {
  let session: AuthSession

  beforeEach(() => {
    jest.clearAllMocks()
    session = new AuthSession('test-ksef-token', '1234567890', 'test')
  })

  describe('authenticate()', () => {
    it('should obtain accessToken and refreshToken through the full challenge flow', async () => {
      // 1. challenge
      mockAxios.post.mockResolvedValueOnce({
        data: { challenge: 'abc123', timestamp: 1700000000000 }
      })
      // 2. GET public key certs (called inside encryptToken)
      mockPublicKeyCerts()
      // 3. submit ksef-token auth
      mockAxios.post.mockResolvedValueOnce({
        data: { authenticationToken: { token: 'temp-auth-token' }, referenceNumber: 'ref-001' }
      })
      // 4. poll status → success
      mockAxios.get.mockResolvedValueOnce({
        data: { status: { code: 200, description: 'Uwierzytelnianie zakończone sukcesem' } }
      })
      // 5. redeem tokens
      mockAxios.post.mockResolvedValueOnce({
        data: { accessToken: tok('jwt-access-token'), refreshToken: tok('jwt-refresh-token') }
      })

      const tokens = await session.authenticate()

      expect(tokens.accessToken).toBe('jwt-access-token')
      expect(tokens.refreshToken).toBe('jwt-refresh-token')
      expect(tokens.accessTokenExpiresAt).toBeGreaterThan(Date.now())
    })

    it('should retry status poll until success', async () => {
      mockAxios.post.mockResolvedValueOnce({
        data: { challenge: 'abc', timestamp: 1700000000000 }
      })
      mockPublicKeyCerts()
      mockAxios.post.mockResolvedValueOnce({
        data: { authenticationToken: { token: 'temp' }, referenceNumber: 'ref-002' }
      })
      // first poll: in progress
      mockAxios.get.mockResolvedValueOnce({
        data: { status: { code: 100, description: 'Uwierzytelnianie w toku' } }
      })
      // second poll: success
      mockAxios.get.mockResolvedValueOnce({
        data: { status: { code: 200, description: 'Uwierzytelnianie zakończone sukcesem' } }
      })
      mockAxios.post.mockResolvedValueOnce({
        data: { accessToken: tok('jwt-access'), refreshToken: tok('jwt-refresh') }
      })

      const tokens = await session.authenticate()
      expect(tokens.accessToken).toBe('jwt-access')
      // GET calls: 1 (public key) + 2 (status polls) = 3
      expect(mockAxios.get).toHaveBeenCalledTimes(3)
    })

    it('should throw if authentication fails (status.code 400)', async () => {
      mockAxios.post.mockResolvedValueOnce({
        data: { challenge: 'abc', timestamp: 1700000000000 }
      })
      mockPublicKeyCerts()
      mockAxios.post.mockResolvedValueOnce({
        data: { authenticationToken: { token: 'temp' }, referenceNumber: 'ref-003' }
      })
      mockAxios.get.mockResolvedValueOnce({
        data: { status: { code: 400, description: 'Błąd uwierzytelniania' } }
      })

      await expect(session.authenticate()).rejects.toThrow('Błąd uwierzytelniania')
    })
  })

  describe('getValidAccessToken()', () => {
    it('should return cached token if not expired', async () => {
      mockAxios.post
        .mockResolvedValueOnce({ data: { challenge: 'c', timestamp: 1700000000000 } })
        .mockResolvedValueOnce({ data: { authenticationToken: { token: 't' }, referenceNumber: 'r' } })
        .mockResolvedValueOnce({ data: { accessToken: tok('at1'), refreshToken: tok('rt1') } })
      mockPublicKeyCerts()
      mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })

      await session.authenticate()
      const token1 = await session.getValidAccessToken()
      const token2 = await session.getValidAccessToken()

      expect(token1).toBe('at1')
      expect(token2).toBe('at1')
      // 3 POSTs: challenge, ksef-token, redeem
      expect(mockAxios.post).toHaveBeenCalledTimes(3)
    })

    it('should refresh accessToken when expired', async () => {
      mockAxios.post
        .mockResolvedValueOnce({ data: { challenge: 'c', timestamp: 1700000000000 } })
        .mockResolvedValueOnce({ data: { authenticationToken: { token: 't' }, referenceNumber: 'r' } })
        .mockResolvedValueOnce({ data: { accessToken: tok('at-expired'), refreshToken: tok('rt1') } })
      mockPublicKeyCerts()
      mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })

      await session.authenticate()
      session.expireAccessTokenForTest()

      // refresh call
      mockAxios.post.mockResolvedValueOnce({
        data: { accessToken: tok('at-refreshed'), refreshToken: tok('rt2') }
      })

      const token = await session.getValidAccessToken()
      expect(token).toBe('at-refreshed')
    })
  })

  describe('KSeF 2.0 response shapes', () => {
    function mockAuthFlow(redeemData: unknown): void {
      mockAxios.post
        .mockResolvedValueOnce({ data: { challenge: 'c', timestampMs: 1700000000000 } })
        .mockResolvedValueOnce({ data: { authenticationToken: { token: 't' }, referenceNumber: 'r' } })
        .mockResolvedValueOnce({ data: redeemData })
      mockPublicKeyCerts()
      mockAxios.get.mockResolvedValueOnce({ data: { status: { code: 200, description: 'OK' } } })
    }

    it('should use accessToken.validUntil as expiry', async () => {
      mockAuthFlow({ accessToken: tok('at', '2099-06-01T12:00:00Z'), refreshToken: tok('rt') })
      const tokens = await session.authenticate()
      expect(tokens.accessToken).toBe('at')
      expect(tokens.accessTokenExpiresAt).toBe(Date.parse('2099-06-01T12:00:00Z'))
    })

    it('should send the token string (not an object) as Bearer', async () => {
      mockAuthFlow({ accessToken: tok('at-string'), refreshToken: tok('rt') })
      const token = await session.getValidAccessToken()
      expect(typeof token).toBe('string')
      expect(token).toBe('at-string')
    })

    it('should keep existing refreshToken when refresh returns only accessToken', async () => {
      mockAuthFlow({ accessToken: tok('at1'), refreshToken: tok('rt-original') })
      await session.authenticate()

      session.expireAccessTokenForTest()
      mockAxios.post.mockResolvedValueOnce({ data: { accessToken: tok('at2') } })
      expect(await session.getValidAccessToken()).toBe('at2')

      session.expireAccessTokenForTest()
      mockAxios.post.mockResolvedValueOnce({ data: { accessToken: tok('at3') } })
      expect(await session.getValidAccessToken()).toBe('at3')

      const lastCall = mockAxios.post.mock.calls[mockAxios.post.mock.calls.length - 1]
      expect(lastCall[0]).toBe('/auth/token/refresh')
      expect(lastCall[2].headers.Authorization).toBe('Bearer rt-original')
    })

    it('should throw a clear error when redeem response has no token', async () => {
      mockAuthFlow({ accessToken: { validUntil: FUTURE_ISO } })
      await expect(session.authenticate()).rejects.toThrow(/token/i)
    })

    it('should include status details in the error on failure', async () => {
      mockAxios.post
        .mockResolvedValueOnce({ data: { challenge: 'c', timestampMs: 1700000000000 } })
        .mockResolvedValueOnce({ data: { authenticationToken: { token: 't' }, referenceNumber: 'r' } })
      mockPublicKeyCerts()
      mockAxios.get.mockResolvedValueOnce({
        data: { status: { code: 450, description: 'Nieprawidłowy token', details: ['Token unieważniony'] } }
      })
      await expect(session.authenticate()).rejects.toThrow(/Nieprawidłowy token.*Token unieważniony/)
    })
  })
})
