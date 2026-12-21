const app = {
  getPath: jest.fn((name: string) => `/tmp/ksef-test-${name}`),
  getName: jest.fn(() => 'ksef-local-project'),
  isReady: jest.fn(() => true)
}

const safeStorage = {
  isEncryptionAvailable: jest.fn(() => true),
  encryptString: jest.fn((str: string) => Buffer.from(`enc:${str}`)),
  decryptString: jest.fn((buf: Buffer) => buf.toString().replace('enc:', ''))
}

const Notification = jest.fn().mockImplementation(() => ({
  show: jest.fn()
}))

const ipcMain = {
  handle: jest.fn(),
  on: jest.fn(),
  emit: jest.fn()
}

const BrowserWindow = {
  getAllWindows: jest.fn(() => []),
  getFocusedWindow: jest.fn(() => null)
}

export { app, safeStorage, Notification, ipcMain, BrowserWindow }
export default { app, safeStorage, Notification, ipcMain, BrowserWindow }
