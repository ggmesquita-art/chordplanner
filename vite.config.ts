import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { renderSw } from './src/sw/precache.ts'

const WORKLET_SRC = resolve(process.cwd(), 'node_modules/spessasynth_lib/dist/spessasynth_processor.min.js')
const SF2_MAX_BYTES = 250 * 1024 * 1024

function isSafeHttpsUrl(raw: string, requireMusicalArtifactsHost: boolean): URL | null {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  const host = parsed.hostname.toLowerCase()
  if (requireMusicalArtifactsHost) {
    return host === 'musical-artifacts.com' || host.endsWith('.musical-artifacts.com') ? parsed : null
  }
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return null
  }
  return parsed
}

async function fetchSafeArtifactFile(initialUrl: string): Promise<Response> {
  let current = isSafeHttpsUrl(initialUrl, true)
  if (!current) {
    return new Response('URL não permitida', { status: 403 })
  }
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetch(current.href, { redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) return new Response('Redirecionamento inválido', { status: 502 })
      const next = isSafeHttpsUrl(new URL(loc, current.href).href, false)
      if (!next) return new Response('Host de redirecionamento bloqueado', { status: 403 })
      current = next
      continue
    }
    return res
  }
  return new Response('Excesso de redirecionamentos', { status: 502 })
}

/** Copia o worklet do SpessaSynth no build e serve worklet + proxy de download no vite dev. */
function spessasynthPlugin(): Plugin {
  return {
    name: 'chordplanner-spessasynth',
    configureServer(server) {
      server.middlewares.use('/spessasynth_processor.min.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
        res.end(readFileSync(WORKLET_SRC))
      })
      server.middlewares.use('/api/musical-artifacts-file', (req, res) => {
        const reqUrl = new URL(req.url ?? '/', 'http://localhost')
        const rawTarget = reqUrl.searchParams.get('url') ?? ''
        void fetchSafeArtifactFile(rawTarget)
          .then(async (upstream) => {
            if (!upstream.ok) {
              res.statusCode = upstream.status
              res.end(await upstream.text())
              return
            }
            const len = Number(upstream.headers.get('content-length') ?? 0)
            if (len > SF2_MAX_BYTES) {
              res.statusCode = 413
              res.end('Arquivo excede 250 MB')
              return
            }
            const buf = Buffer.from(await upstream.arrayBuffer())
            if (buf.byteLength > SF2_MAX_BYTES) {
              res.statusCode = 413
              res.end('Arquivo excede 250 MB')
              return
            }
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/octet-stream')
            res.end(buf)
          })
          .catch(() => {
            res.statusCode = 502
            res.end('Erro ao baixar arquivo do Musical Artifacts')
          })
      })
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'spessasynth_processor.min.js',
        source: readFileSync(WORKLET_SRC),
      })
    },
  }
}

/** Arquivos de um diretório (recursivo), caminhos relativos com "/". */
function listar(dir: string, pref = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? listar(join(dir, d.name), `${pref}${d.name}/`) : [`${pref}${d.name}`],
  )
}

/** Gera sw.js no build com o app shell (HTML, chunks, assets e public/). */
function swPlugin(): Plugin {
  let publicDir = ''
  return {
    name: 'chordplanner-sw',
    apply: 'build',
    configResolved(c) {
      publicDir = c.publicDir
    },
    generateBundle(_, bundle) {
      // o HTML é emitido por outro plugin, possivelmente depois deste hook: entra explicitamente
      const arquivos = [...Object.keys(bundle), 'index.html']
      try {
        arquivos.push(...listar(publicDir))
      } catch {
        // sem public/
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: renderSw(arquivos) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), spessasynthPlugin(), swPlugin()],
  server: {
    proxy: {
      '/api/musical-artifacts': {
        target: 'https://musical-artifacts.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/musical-artifacts/, ''),
      },
    },
  },
})
