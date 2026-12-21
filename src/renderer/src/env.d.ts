/// <reference types="vite/client" />

import type { KsefAPI } from '../../preload/index'

declare global {
  interface Window {
    ksefAPI: KsefAPI
  }
}
