import { test, expect } from '@playwright/test'

/**
 * Integration tests for the real LocalDownloadModule.
 *
 * Loads test-shim.bundle.js, which instantiates the actual
 * LocalDownloadModule and registers an EventCaptureModule alongside it.
 * All assertions target real module behaviour.
 */

// ---------------------------------------------------------------------------
// Helpers (run inside browser page via page.evaluate)
// ---------------------------------------------------------------------------

/** Wait until the test shim has finished loading. */
async function waitForModuleSetup(page: import('@playwright/test').Page) {
  await page.waitForFunction(() => (window as any).__localDownloadShimLoaded === true)
}

/** Inject config with local_download enabled and a user identifier. */
async function seedConfigEnabled(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    ;(window as any).chrome.storage.local._data.rexIdentifier = 'test-participant-001'
    ;(window as any).chrome.storage.local._data.REXConfiguration = { local_download: { enabled: true } }
  })
  await page.evaluate(() => (window as any).__localDownloadPlugin.refreshConfiguration())
}

/** Inject config with local_download disabled. */
async function seedConfigDisabled(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    ;(window as any).chrome.storage.local._data.rexIdentifier = 'test-participant-001'
    ;(window as any).chrome.storage.local._data.REXConfiguration = { local_download: { enabled: false } }
  })
  await page.evaluate(() => (window as any).__localDownloadPlugin.refreshConfiguration())
}

/** Wait for the module to pick up the enabled flag. */
async function waitForEnabled(page: import('@playwright/test').Page, expected: boolean) {
  await page.waitForFunction(
    (exp) => (window as any).__localDownloadPlugin.enabled === exp,
    expected,
    { timeout: 5_000 }
  )
}

/** Dispatch a logEvent through rex-core's dispatchEvent to all registered modules,
 *  then force-flush queued data points to IndexedDB (bypasses 1s debounce). */
async function dispatchLogEvent(
  page: import('@playwright/test').Page,
  name: string,
  extraFields: Record<string, unknown> = {}
) {
  await page.evaluate(async ({ name, extraFields }) => {
    const event = { name, ...extraFields, date: Date.now() }
    ;(window as any).__dispatchEvent(event)
    await (window as any).__flushDataPoints()
  }, { name, extraFields })
}

/** Wait for IndexedDB data points to reach a target count. */
async function waitForPointCount(page: import('@playwright/test').Page, count: number) {
  await page.waitForFunction(
    async (expected) => {
      const response = await (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
      return response && response.totalPoints >= expected
    },
    count,
    { timeout: 10_000 }
  )
}

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

test.describe('LocalDownloadModule — Initialization', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
  })

  test('module loads and shim flag is set', async ({ page }) => {
    const loaded = await page.evaluate(() => (window as any).__localDownloadShimLoaded)
    expect(loaded).toBe(true)
  })

  test('module is disabled by default (no config)', async ({ page }) => {
    const enabled = await page.evaluate(() => (window as any).__localDownloadPlugin.enabled)
    expect(enabled).toBe(false)
  })

  test('module name is correct', async ({ page }) => {
    const name = await page.evaluate(() => (window as any).__localDownloadPlugin.moduleName())
    expect(name).toBe('LocalDownloadModule')
  })
})

test.describe('LocalDownloadModule — Enabled Flag', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
  })

  test('becomes enabled when config has enabled: true', async ({ page }) => {
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)

    const enabled = await page.evaluate(() => (window as any).__localDownloadPlugin.enabled)
    expect(enabled).toBe(true)
  })

  test('stays disabled when config has enabled: false', async ({ page }) => {
    await seedConfigDisabled(page)

    // Give the module time to process, then check still disabled
    await page.waitForTimeout(500)

    const enabled = await page.evaluate(() => (window as any).__localDownloadPlugin.enabled)
    expect(enabled).toBe(false)
  })

  test('can be toggled from enabled to disabled', async ({ page }) => {
    // Enable first
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)

    // Now disable
    await seedConfigDisabled(page)
    await waitForEnabled(page, false)

    const enabled = await page.evaluate(() => (window as any).__localDownloadPlugin.enabled)
    expect(enabled).toBe(false)
  })
})

test.describe('LocalDownloadModule — logEvent & Data Storage', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)
  })

  test('logEvent stores data points when enabled', async ({ page }) => {
    await dispatchLogEvent(page, 'test-generator', { foo: 'bar' })

    // Wait for persistence (debounced at 1s)
    await waitForPointCount(page, 1)

    const status = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect(status).toBeTruthy()
    expect((status as any).totalPoints).toBeGreaterThanOrEqual(1)
  })

  test('logEvent does NOT store data points when disabled', async ({ page }) => {
    // Disable the module
    await seedConfigDisabled(page)
    await waitForEnabled(page, false)

    await dispatchLogEvent(page, 'test-generator', { foo: 'bar' })

    // Wait a bit to ensure nothing was persisted
    await page.waitForTimeout(2000)

    const status = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((status as any).totalPoints).toBe(0)
  })

  test('multiple logEvent calls accumulate data points', async ({ page }) => {
    await dispatchLogEvent(page, 'generator-a', { value: 1 })
    // Wait for the first persist cycle (debounced at 1s)
    await waitForPointCount(page, 1)

    await dispatchLogEvent(page, 'generator-b', { value: 2 })
    await waitForPointCount(page, 2)

    await dispatchLogEvent(page, 'generator-c', { value: 3 })
    await waitForPointCount(page, 3)

    const status = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((status as any).totalPoints).toBeGreaterThanOrEqual(3)
  })

  test('logEvent ignores events without a name', async ({ page }) => {
    await page.evaluate(() => {
      ;(window as any).__localDownloadPlugin.logEvent({ foo: 'no-name-field' })
    })

    await page.waitForTimeout(2000)

    const status = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((status as any).totalPoints).toBe(0)
  })
})

test.describe('LocalDownloadModule — getLocalDownloadPoints (Metadata)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)
  })

  test('returned points include passive-data-metadata in PDK format', async ({ page }) => {
    await dispatchLogEvent(page, 'pdk-format-test', { custom: 'value' })
    await waitForPointCount(page, 1)

    const points = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadPoints' })
    ) as any[]

    expect(points.length).toBeGreaterThanOrEqual(1)

    const point = points[0]
    expect(point['passive-data-metadata']).toBeTruthy()

    const metadata = point['passive-data-metadata']
    expect(metadata['source']).toBe('test-participant-001')
    expect(metadata['generator-id']).toBe('pdk-format-test')
    expect(metadata['generator']).toContain('pdk-format-test')
    expect(metadata['generator']).toContain('Rex Local Download Test')
    expect(typeof metadata['timestamp']).toBe('number')
    expect(typeof metadata['timezone']).toBe('string')
    expect(metadata['group']).toBe('test-participant-001')
    expect(metadata['encrypted_transmission']).toBe(false)
    expect(metadata['configuration-hash']).toBeTruthy()
  })

  test('metadata timestamp is date / 1000 (Unix seconds)', async ({ page }) => {
    const beforeMs = Date.now()
    await dispatchLogEvent(page, 'timestamp-test', {})
    await waitForPointCount(page, 1)

    const points = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadPoints' })
    ) as any[]

    const timestamp = points[0]['passive-data-metadata']['timestamp']
    // Timestamp should be in seconds, roughly between before and now
    expect(timestamp).toBeGreaterThanOrEqual(beforeMs / 1000 - 1)
    expect(timestamp).toBeLessThanOrEqual(Date.now() / 1000 + 1)
  })
})

test.describe('LocalDownloadModule — clearLocalDownloadData', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)
  })

  test('clearing removes all stored data points', async ({ page }) => {
    // Store some data (wait between for debounce)
    await dispatchLogEvent(page, 'clear-test-a', { a: 1 })
    await waitForPointCount(page, 1)
    await dispatchLogEvent(page, 'clear-test-b', { b: 2 })
    await waitForPointCount(page, 2)

    // Verify data exists
    const beforeStatus = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((beforeStatus as any).totalPoints).toBeGreaterThanOrEqual(2)

    // Clear all data
    const clearResult = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'clearLocalDownloadData' })
    )
    expect((clearResult as any).success).toBe(true)

    // Verify data is gone
    const afterStatus = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((afterStatus as any).totalPoints).toBe(0)
  })

  test('getLocalDownloadPoints returns empty array after clear', async ({ page }) => {
    await dispatchLogEvent(page, 'clear-test', { x: 1 })
    await waitForPointCount(page, 1)

    await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'clearLocalDownloadData' })
    )

    const points = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadPoints' })
    )
    expect(points).toEqual([])
  })
})

test.describe('LocalDownloadModule — EventCapture (coexistence)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)
  })

  test('EventCaptureModule also receives logEvent calls', async ({ page }) => {
    // Reset captured events
    await page.evaluate(() => { (window as any).__capturedEvents = [] })

    await dispatchLogEvent(page, 'coexistence-test', { data: 'hello' })

    // EventCaptureModule should have captured the event too
    const captured = await page.evaluate(() => (window as any).__capturedEvents)
    expect(captured.length).toBeGreaterThanOrEqual(1)
    expect(captured[0].name).toBe('coexistence-test')
  })
})

test.describe('LocalDownloadModule — getLocalDownloadRecords & deleteLocalDownloadPoints', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/test-page.html')
    await waitForModuleSetup(page)
    await seedConfigEnabled(page)
    await waitForEnabled(page, true)
  })

  test('getLocalDownloadRecords returns raw records with their IDs', async ({ page }) => {
    await dispatchLogEvent(page, 'records-test', { foo: 'bar' })
    await waitForPointCount(page, 1)

    const records = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadRecords' })
    ) as any[]

    expect(records.length).toBe(1)
    expect(typeof records[0].dataPointId).toBe('number')
    expect(records[0].generatorId).toBe('records-test')
    expect(records[0].dataPoint.foo).toBe('bar')
    expect(typeof records[0].date).toBe('number')
  })

  test('deleteLocalDownloadPoints removes only the named records', async ({ page }) => {
    await dispatchLogEvent(page, 'delete-me', { a: 1 })
    await waitForPointCount(page, 1)
    await dispatchLogEvent(page, 'keep-me', { b: 2 })
    await waitForPointCount(page, 2)

    const before = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadRecords' })
    ) as any[]
    const doomedIds = before.filter((r) => r.generatorId === 'delete-me').map((r) => r.dataPointId)

    const result = await page.evaluate(
      (ids) => (window as any).__sendMessage({ messageType: 'deleteLocalDownloadPoints', dataPointIds: ids }),
      doomedIds
    )
    expect((result as any).success).toBe(true)
    expect((result as any).deleted).toBe(1)

    const after = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadRecords' })
    ) as any[]
    expect(after.length).toBe(1)
    expect(after[0].generatorId).toBe('keep-me')
  })

  test('deleteLocalDownloadPoints without an ID list deletes nothing', async ({ page }) => {
    await dispatchLogEvent(page, 'survivor', { a: 1 })
    await waitForPointCount(page, 1)

    const result = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'deleteLocalDownloadPoints' })
    )
    expect((result as any).success).toBe(true)
    expect((result as any).deleted).toBe(0)

    const status = await page.evaluate(
      () => (window as any).__sendMessage({ messageType: 'getLocalDownloadStatus' })
    )
    expect((status as any).totalPoints).toBe(1)
  })
})
