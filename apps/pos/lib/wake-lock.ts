/** Keep the phone screen awake while scanning when the API is available. */
export async function requestWakeLock(): Promise<{ release: () => void }> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const wake = nav && 'wakeLock' in nav ? (nav as Navigator & { wakeLock: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock : null;
  if (!wake) {
    return { release: () => undefined };
  }
  try {
    const sentinel = await wake.request('screen');
    return {
      release: () => {
        void sentinel.release().catch(() => undefined);
      },
    };
  } catch {
    return { release: () => undefined };
  }
}
