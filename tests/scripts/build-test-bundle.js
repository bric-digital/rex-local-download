#!/usr/bin/env node

/**
 * Build script to bundle rex-local-download modules for browser testing.
 * Uses esbuild to create browser-compatible bundles.
 */

import * as esbuild from 'esbuild'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { mkdir } from 'fs/promises'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const srcDir = join(__dirname, '../../src')
const testSrcDir = join(__dirname, '../src')
const outputDir = join(__dirname, '../src/build')

// Ensure output directory exists
await mkdir(outputDir, { recursive: true })

const modules = [
  {
    name: 'service-worker',
    input: join(srcDir, 'service-worker.mts'),
    output: join(outputDir, 'service-worker.bundle.js')
  },
  {
    name: 'extension',
    input: join(srcDir, 'extension.mts'),
    output: join(outputDir, 'extension.bundle.js')
  },
  {
    // Test shim: loads the real LocalDownloadModule plus an EventCaptureModule.
    // Used by test-page.html to exercise the actual module code.
    name: 'test-shim',
    input: join(testSrcDir, 'test-shim.mts'),
    output: join(outputDir, 'test-shim.bundle.js')
  }
]

try {
  for (const module of modules) {
    await esbuild.build({
      entryPoints: [module.input],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2021',
      outfile: module.output,
      sourcemap: true,
      resolveExtensions: ['.mts', '.ts', '.js', '.mjs'],
      mainFields: ['module', 'main'],
      conditions: ['import', 'module', 'default'],
      define: {
        'chrome': 'globalThis.chrome'
      }
    })

    console.log(`✅ ${module.name} bundle created: ${module.output}`)
  }

  console.log('\n✅ All bundles created successfully')
  console.log('   You can now run: npm test')
} catch (error) {
  console.error('❌ Build failed:', error)
  process.exit(1)
}
