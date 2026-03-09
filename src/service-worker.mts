import rexCorePlugin, { REXServiceWorkerModule, registerREXModule } from '@bric/rex-core/service-worker'
import { REXConfiguration } from '@bric/rex-core/extension'

const LOCAL_DOWNLOAD_DATABASE_VERSION = 1

class LocalDownloadModule extends REXServiceWorkerModule {
  enabled: boolean = false
  database: IDBDatabase | null = null
  queuedPoints: { generatorId: string; dataPoint: object; date: number }[] = []
  lastPersisted: number = 0

  constructor() {
    super()
  }

  moduleName() {
    return 'LocalDownloadModule'
  }

  setup() {
    const request = indexedDB.open('rex_local_download', LOCAL_DOWNLOAD_DATABASE_VERSION)

    request.onerror = (event) => {
      console.error(`[rex-local-download] Unable to open database: ${event}`)
    }

    request.onsuccess = () => {
      this.database = request.result

      console.log('[rex-local-download] Successfully opened database.')
    }

    request.onupgradeneeded = (event) => {
      this.database = request.result

      switch ((event as IDBVersionChangeEvent).oldVersion) {
        case 0: {
          const dataPoints = this.database.createObjectStore('dataPoints', {
            keyPath: 'dataPointId',
            autoIncrement: true
          })

          dataPoints.createIndex('generatorId', 'generatorId', { unique: false })
          dataPoints.createIndex('date', 'date', { unique: false })

          console.log('[rex-local-download] Successfully created database schema.')
        }
      }
    }

    this.refreshConfiguration()

    // React to configuration updates (e.g. after identifier is set and remote config is fetched)
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return
      if (changes.REXConfiguration) {
        this.refreshConfiguration()
      }
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleMessage(message: any, _sender: any, sendResponse: (response: any) => void): boolean {
    if (message.messageType === 'getLocalDownloadStatus') {
      this.getStatus()
        .then((status) => sendResponse(status))
        .catch((error) => {
          console.error('[rex-local-download] Error getting status:', error)
          sendResponse({ totalPoints: 0 })
        })
      return true
    }

    if (message.messageType === 'getLocalDownloadPoints') {
      this.getAllPointsWithMetadata()
        .then((points) => sendResponse(points))
        .catch((error) => {
          console.error('[rex-local-download] Error getting points:', error)
          sendResponse([])
        })
      return true
    }

    if (message.messageType === 'clearLocalDownloadData') {
      this.clearAllData()
        .then(() => sendResponse({ success: true }))
        .catch((error) => {
          console.error('[rex-local-download] Error clearing data:', error)
          sendResponse({ success: false })
        })
      return true
    }

    return false
  }

  refreshConfiguration() {
    rexCorePlugin.fetchConfiguration()
      .then((configuration: REXConfiguration) => {
        if (configuration !== undefined) {
          const localDownloadConfig = configuration['local_download']

          if (localDownloadConfig !== undefined) {
            this.updateConfiguration(localDownloadConfig)
            return
          }
        }

        setTimeout(() => {
          this.refreshConfiguration()
        }, 1000)
      })
  }

  updateConfiguration(config: Record<string, unknown>) {
    this.enabled = config['enabled'] === true
    console.log(`[rex-local-download] Module ${this.enabled ? 'enabled' : 'disabled'}`)
  }

  logEvent(event: object) {
    if (!this.enabled) {
      return
    }

    if (event !== undefined) {
      if (['', null, undefined].includes(event['name' as keyof object]) === false) {
        console.log('[rex-local-download] Enqueue data point for local storage:')
        console.log(event)

        this.enqueueDataPoint(event['name' as keyof object] as string, event)
      }
    }
  }

  enqueueDataPoint(generatorId: string, dataPoint: object) {
    if (generatorId === null || dataPoint === null) {
      return
    }

    const payload: { generatorId: string; dataPoint: object; date: number } = {
      generatorId,
      dataPoint,
      date: 0
    }

    if ((dataPoint as Record<string, unknown>).date !== undefined) {
      payload.date = (dataPoint as Record<string, unknown>).date as number
    } else {
      payload.date = Date.now()
    }

    this.queuedPoints.push(payload)

    if (this.queuedPoints.length > 0 && (Date.now() - this.lastPersisted) > 1000) {
      this.persistDataPoints()
        .then((pointsSaved) => {
          console.log(`[rex-local-download] ${pointsSaved} points saved successfully.`)
        })
    }
  }

  async persistDataPoints(): Promise<number> {
    return new Promise<number>((resolve) => {
      this.lastPersisted = Date.now()

      let pointsSaved = 0

      const storePoint = () => {
        if (this.queuedPoints.length === 0) {
          resolve(pointsSaved)
        } else {
          if (this.database === null) {
            resolve(pointsSaved)
            return
          }

          const objectStore = this.database.transaction(['dataPoints'], 'readwrite').objectStore('dataPoints')

          const point = this.queuedPoints.pop()

          const request = objectStore.add(point)

          request.onsuccess = function () {
            console.log(`[rex-local-download] Data point saved: ${point!.generatorId}.`)

            pointsSaved += 1

            storePoint()
          }

          request.onerror = function (event) {
            console.error(`[rex-local-download] Data point save failed: ${point!.generatorId}.`)
            console.error(event)

            resolve(pointsSaved)
          }
        }
      }

      storePoint()
    })
  }

  async getStatus(): Promise<{ totalPoints: number }> {
    return new Promise<{ totalPoints: number }>((resolve) => {
      if (this.database === null) {
        resolve({ totalPoints: 0 })
        return
      }

      const transaction = this.database.transaction(['dataPoints'], 'readonly')
      const objectStore = transaction.objectStore('dataPoints')
      const countRequest = objectStore.count()

      countRequest.onsuccess = () => {
        resolve({ totalPoints: countRequest.result })
      }

      countRequest.onerror = () => {
        resolve({ totalPoints: 0 })
      }
    })
  }

  async getAllPointsWithMetadata(): Promise<object[]> {
    return new Promise<object[]>((resolve) => {
      if (this.database === null) {
        resolve([])
        return
      }

      const transaction = this.database.transaction(['dataPoints'], 'readonly')
      const objectStore = transaction.objectStore('dataPoints')
      const request = objectStore.getAll()

      request.onsuccess = () => {
        const points = request.result

        const manifest = chrome.runtime.getManifest()
        const userAgent = manifest.name + '/' + manifest.version + ' ' + navigator.userAgent

        // Get identifier from storage
        chrome.storage.local.get('rexIdentifier')
          .then((result) => {
            const identifier = (result.rexIdentifier ?? 'unknown-id').toString().trim()
            const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

            const enrichedPoints = points.map((point) => {
              const enriched = { ...point.dataPoint }

              if (point.date === undefined) {
                point.date = Date.now()
              }

              enriched['passive-data-metadata'] = {
                'source': identifier,
                'generator': point.generatorId + ': ' + userAgent,
                'generator-id': point.generatorId,
                'timestamp': point.date / 1000,
                'timezone': timezone,
                'group': identifier,
                'encrypted_transmission': false
              }

              return enriched
            })

            resolve(enrichedPoints)
          })
          .catch(() => {
            resolve([])
          })
      }

      request.onerror = () => {
        resolve([])
      }
    })
  }

  async clearAllData(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.database === null) {
        resolve()
        return
      }

      const transaction = this.database.transaction(['dataPoints'], 'readwrite')
      const objectStore = transaction.objectStore('dataPoints')
      const request = objectStore.clear()

      request.onsuccess = () => {
        console.log('[rex-local-download] All data cleared.')
        resolve()
      }

      request.onerror = (event) => {
        console.error('[rex-local-download] Failed to clear data:', event)
        reject(event)
      }
    })
  }
}

const plugin = new LocalDownloadModule()

registerREXModule(plugin)

export default plugin
