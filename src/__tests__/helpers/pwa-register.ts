/** Замена модуля «virtual:pwa-register/react»: в сборку его подставляет плагин PWA. */
export function useRegisterSW(_options?: unknown) {
  return {
    needRefresh: [false, () => {}],
    offlineReady: [false, () => {}],
    updateServiceWorker: async () => {},
  };
}
