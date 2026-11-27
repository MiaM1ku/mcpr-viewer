/// <reference types="vite/client" />

declare global {
  interface Window {
    __MCPR_WASM_URL__?: string;
    __MCPR_INITIAL_CONFIG__?: {
      url?: string;
      player?: string;
      startMs?: number;
      assetCdn?: string;
    };
  }
}

export {};
