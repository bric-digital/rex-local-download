import { REXExtensionModule } from '@bric/rex-core/extension'
import { type REXUIDefinition } from '@bric/rex-core/common'

console.log('[rex-local-download] Extension module loaded')

class LocalDownloadExtensionModule extends REXExtensionModule {
  setup(): void {
    console.log('[rex-local-download] Setting up extension module')
  }

  fetchHtmlInterface(identifier: string): string | null {
    if (identifier !== 'local-download') {
      return null
    }

    return '<div class="col-12" id="local-download-container">' +
      '<div class="d-flex align-items-center mb-3">' +
        '<button class="btn btn-outline-secondary btn-sm me-3" id="back-to-main">' +
          '<i class="bi bi-arrow-left me-1"></i>Back to Main' +
        '</button>' +
        '<h4 class="mb-0">Local Download</h4>' +
      '</div>' +
      '<div class="card mb-3">' +
        '<div class="card-body">' +
          '<h5 class="card-title"><i class="bi bi-database me-2"></i>Data Status</h5>' +
          '<p class="mb-1">' +
            'Total data points collected: ' +
            '<span class="fw-bold" id="total-points-count">Loading...</span>' +
          '</p>' +
        '</div>' +
      '</div>' +
      '<div class="d-flex gap-2">' +
        '<button class="btn btn-primary" id="download-all-btn">' +
          '<i class="bi bi-download me-1"></i>Download All Data' +
        '</button>' +
        '<button class="btn btn-danger" id="clear-all-btn">' +
          '<i class="bi bi-trash me-1"></i>Clear All Data' +
        '</button>' +
      '</div>' +
    '</div>'
  }

  activateInterface(uiDefinition: REXUIDefinition): boolean {
    if (uiDefinition.identifier !== 'local-download') {
      return false
    }

    this.initializeAsync().catch((error) => {
      console.error('[rex-local-download] Failed to initialize:', error)
    })

    return true
  }

  private async initializeAsync(): Promise<void> {
    await this.waitForElement('#local-download-container')
    this.setupEventListeners()
    await this.refreshStatus()
  }

  private async waitForElement(selector: string): Promise<Element> {
    return new Promise((resolve) => {
      if (document.querySelector(selector)) {
        resolve(document.querySelector(selector)!)
        return
      }

      const observer = new MutationObserver(() => {
        if (document.querySelector(selector)) {
          observer.disconnect()
          resolve(document.querySelector(selector)!)
        }
      })

      observer.observe(document.body, {
        childList: true,
        subtree: true
      })
    })
  }

  private setupEventListeners(): void {
    const downloadBtn = document.getElementById('download-all-btn')
    if (downloadBtn) {
      downloadBtn.addEventListener('click', () => {
        this.downloadData()
      })
    }

    const clearBtn = document.getElementById('clear-all-btn')
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        this.clearData()
      })
    }
  }

  private async refreshStatus(): Promise<void> {
    const statusEl = document.getElementById('total-points-count')
    if (!statusEl) return

    try {
      const response = await chrome.runtime.sendMessage({
        messageType: 'getLocalDownloadStatus'
      })

      if (response) {
        statusEl.textContent = String(response.totalPoints || 0)
      } else {
        statusEl.textContent = '0'
      }
    } catch (error) {
      console.error('[rex-local-download] Failed to get status:', error)
      statusEl.textContent = 'Error'
    }
  }

  private async downloadData(): Promise<void> {
    const downloadBtn = document.getElementById('download-all-btn')
    if (downloadBtn) {
      downloadBtn.setAttribute('disabled', 'true')
      downloadBtn.textContent = 'Preparing download...'
    }

    try {
      const points = await chrome.runtime.sendMessage({
        messageType: 'getLocalDownloadPoints'
      })

      if (!points || points.length === 0) {
        alert('No data points to download.')
        return
      }

      const jsonString = JSON.stringify(points, null, 2)
      const blob = new Blob([jsonString], { type: 'application/json' })
      const url = URL.createObjectURL(blob)

      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const filename = `rex-local-download-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`

      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)

      console.log(`[rex-local-download] Downloaded ${points.length} data points as ${filename}`)
    } catch (error) {
      console.error('[rex-local-download] Failed to download data:', error)
      alert('Failed to download data. See console for details.')
    } finally {
      if (downloadBtn) {
        downloadBtn.removeAttribute('disabled')
        downloadBtn.textContent = 'Download All Data'
      }
    }
  }

  private async clearData(): Promise<void> {
    if (!confirm('Are you sure you want to delete all locally stored data? This cannot be undone.')) {
      return
    }

    const clearBtn = document.getElementById('clear-all-btn')
    if (clearBtn) {
      clearBtn.setAttribute('disabled', 'true')
      clearBtn.textContent = 'Clearing...'
    }

    try {
      await chrome.runtime.sendMessage({
        messageType: 'clearLocalDownloadData'
      })

      console.log('[rex-local-download] All data cleared')
      await this.refreshStatus()
    } catch (error) {
      console.error('[rex-local-download] Failed to clear data:', error)
      alert('Failed to clear data. See console for details.')
    } finally {
      if (clearBtn) {
        clearBtn.removeAttribute('disabled')
        clearBtn.textContent = 'Clear All Data'
      }
    }
  }
}

export default new LocalDownloadExtensionModule()
