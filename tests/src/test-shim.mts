/**
 * Test shim for rex-local-download service worker module.
 *
 * Loads the real LocalDownloadModule and registers an EventCaptureModule
 * alongside it, so Playwright tests can assert on dispatched events.
 *
 * Load tests/src/build/test-shim.bundle.js in the test page AFTER the
 * chrome mock has been defined on window.
 */
import rexCorePlugin, { registerREXModule, REXServiceWorkerModule, dispatchEvent } from '@bric/rex-core/service-worker'
import localDownloadPlugin from '../../src/service-worker.mts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any

// Set up event capture array. Populated by EventCaptureModule.logEvent.
// Tests reset this with: page.evaluate(() => { window.__capturedEvents = [] })
g.__capturedEvents = []

/**
 * Captures all events dispatched by the local download module for test assertions.
 */
class EventCaptureModule extends REXServiceWorkerModule {
  moduleName(): string { return 'EventCapture' }
  override setup(): void { /* intentional no-op */ }
  override handleMessage(_msg: unknown, _sender: unknown, _sendResponse: (r: unknown) => void): boolean { return false }
  override logEvent(event: object): void {
    const arr = g.__capturedEvents
    if (Array.isArray(arr)) {
      arr.push(event)
    }
  }
}

registerREXModule(new EventCaptureModule())

// Route chrome.runtime.sendMessage to rex-core's handler so the base module's
// getIdentifier call resolves against mocked storage.
g.chrome.runtime.sendMessage = (message: Record<string, unknown>): Promise<unknown> => {
  return new Promise((resolve) => { rexCorePlugin.handleMessage(message, {}, resolve) })
}

// Expose the plugin instance so tests can call methods directly if needed.
g.__localDownloadPlugin = localDownloadPlugin

// Expose a helper that routes a message through rex-core's module dispatch.
//
// Usage in tests:
//   const response = await page.evaluate(() => window.__sendMessage({ messageType: 'getLocalDownloadStatus' }))
g.__sendMessage = (message: Record<string, unknown>): Promise<unknown> => {
  return new Promise((resolve) => {
    rexCorePlugin.handleMessage(message, {}, resolve)
  })
}

// Expose a helper to force-flush queued data points to IndexedDB (bypasses 1s debounce).
g.__flushDataPoints = () => localDownloadPlugin.persistDataPoints()

// Expose dispatchEvent so tests can broadcast events to all registered modules
// (both LocalDownloadModule and EventCaptureModule).
g.__dispatchEvent = dispatchEvent

// Signal that the shim has finished loading.
g.__localDownloadShimLoaded = true
