import { registerREXModule } from '@bric/rex-core/service-worker'
import { REXDataCollectionModule, REXDataPoint, REXDataPointRecord } from '@bric/rex-data-collection/service-worker'

interface LocalDownloadRecord extends REXDataPointRecord {
  exported?: number
}

class LocalDownloadModule extends REXDataCollectionModule {
  enabled: boolean = false

  moduleName(): string { return 'LocalDownloadModule' }

  configKey(): string { return 'local_download' }

  databaseName(): string { return 'rex_local_download' }

  shouldCollect(): boolean { return this.enabled }

  updateConfiguration(section: Record<string, unknown>): void {
    this.enabled = section['enabled'] === true
    console.log(`[rex-local-download] Module ${this.enabled ? 'enabled' : 'disabled'}`)
  }

  exportPoints(records: REXDataPointRecord[]): Promise<REXDataPoint[]> {
    return this.enrichRecords(records)
      .then((points) => {
        const exportedAt = Date.now()

        const stamped: LocalDownloadRecord[] = records.map((record) => {
          const copy: LocalDownloadRecord = { ...record }
          copy.exported = exportedAt
          return copy
        })

        return this.updateRecords(stamped)
          .then(() => {
            return points.map((point) => {
              const metadata = point['passive-data-metadata']

              if (metadata !== undefined) {
                const meta = metadata as unknown as Record<string, unknown>
                meta['group'] = metadata.source
                meta['encrypted_transmission'] = false
              }

              return point
            })
          })
      })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleMessage(message: any, _sender: any, sendResponse: (response: any) => void): boolean {
    if (message.messageType === 'getLocalDownloadStatus') {
      this.countRecords()
        .then((totalPoints) => sendResponse({ totalPoints }))
        .catch((error) => {
          console.error('[rex-local-download] Error getting status:', error)
          sendResponse({ totalPoints: 0 })
        })
      return true
    }

    if (message.messageType === 'getLocalDownloadPoints') {
      this.getAllRecords()
        .then((records) => this.exportPoints(records))
        .then((points) => sendResponse(points))
        .catch((error) => {
          console.error('[rex-local-download] Error getting points:', error)
          sendResponse([])
        })
      return true
    }

    if (message.messageType === 'getLocalDownloadRecords') {
      this.getAllRecords()
        .then((records) => sendResponse(records))
        .catch((error) => {
          console.error('[rex-local-download] Error getting records:', error)
          sendResponse([])
        })
      return true
    }

    if (message.messageType === 'deleteLocalDownloadPoints') {
      this.deleteRecords(Array.isArray(message.dataPointIds) ? message.dataPointIds : [])
        .then((deleted) => sendResponse({ success: true, deleted }))
        .catch((error) => {
          console.error('[rex-local-download] Error deleting points:', error)
          sendResponse({ success: false, deleted: 0 })
        })
      return true
    }

    if (message.messageType === 'clearLocalDownloadData') {
      this.clearRecords()
        .then(() => sendResponse({ success: true }))
        .catch((error) => {
          console.error('[rex-local-download] Error clearing data:', error)
          sendResponse({ success: false })
        })
      return true
    }

    return false
  }
}

const plugin = new LocalDownloadModule()

registerREXModule(plugin)

export default plugin
