import { BrowserWindow, session } from 'electron'
import { lookup } from 'dns'
import { writeFile } from 'fs/promises'
import http from 'http'
import https from 'https'
import { BlockList, isIP } from 'net'
import { join } from 'path'
import { Readable } from 'stream'
import { getLogger } from '../../shared/logger.js'
import { getDraftTempDir } from './application-constants.js'
import { mkdirSync } from 'fs'

const log = getLogger('main/web-page-capture')

const SIZE = { width: 1280, height: 800 }
const TIMEOUT = 20_000
/** Time for scripts and pictures to settle once the page has loaded */
const SETTLE = 1_000
const MAX_REDIRECTS = 5

/**
 * People who write to the bot choose the address, so it must not lead to this
 * computer or to the network it is in.
 */
const privateAddresses = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  privateAddresses.addSubnet(network, prefix, 'ipv4')
}
// Public IPv6 addresses are all in 2000::/3
const publicIPv6 = new BlockList()
publicIPv6.addSubnet('2000::', 3, 'ipv6')
// 6to4 and Teredo, which carry an IPv4 address
privateAddresses.addSubnet('2002::', 16, 'ipv6')
privateAddresses.addSubnet('2001::', 32, 'ipv6')

export function isPublicAddress(address: string): boolean {
  return isIP(address) === 4
    ? !privateAddresses.check(address, 'ipv4')
    : publicIPv6.check(address, 'ipv6') &&
        !privateAddresses.check(address, 'ipv6')
}

function assertPublic(address: string) {
  // The tests have no page to look at but their own
  const { DC_TEST_DIR, DC_TEST_PAGE_ADDRESS } = process.env
  if (DC_TEST_DIR && address === DC_TEST_PAGE_ADDRESS) return
  if (!isPublicAddress(address)) {
    throw new Error(`${address} is not a public address`)
  }
}

/** Looks a name up and checks the very address that is then connected to */
const publicLookup: typeof lookup = ((
  hostname: string,
  options: object,
  callback: (error: Error | null, ...result: any[]) => void
) => {
  lookup(hostname, options, (error, result: any, family) => {
    if (error) return callback(error)
    try {
      const found = Array.isArray(result)
        ? result.map(({ address }) => address)
        : [result]
      found.forEach(assertPublic)
      callback(null, result, family)
    } catch (error) {
      callback(error as Error)
    }
  })
}) as typeof lookup

/** Requests an address from the public internet, and follows redirects */
export async function requestPublic(
  request: Request,
  signal: AbortSignal
): Promise<{ url: string; response: Response }> {
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : null
  let { method } = request
  let url = new URL(request.url)

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`Cannot open ${url.protocol} addresses`)
    }
    // Literal addresses are not looked up
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (isIP(host)) assertPublic(host)

    const headers = Object.fromEntries(request.headers)
    delete headers.host
    headers['accept-encoding'] = 'identity'
    const answer = await new Promise<http.IncomingMessage>(
      (resolve, reject) => {
        const { request: send } = url.protocol === 'https:' ? https : http
        send(url, { method, headers, lookup: publicLookup, signal }, resolve)
          .on('error', reject)
          .end(method === 'GET' || method === 'HEAD' ? undefined : body)
      }
    )

    const status = answer.statusCode ?? 502
    if (status >= 300 && status < 400 && answer.headers.location) {
      answer.resume()
      url = new URL(answer.headers.location, url)
      if (status !== 307 && status !== 308 && method !== 'HEAD') method = 'GET'
      continue
    }

    const responseHeaders = new Headers()
    for (const [name, value] of Object.entries(answer.headers)) {
      for (const each of [value ?? []].flat())
        responseHeaders.append(name, each)
    }
    const empty = status === 204 || status === 304 || method === 'HEAD'
    return {
      url: url.href,
      response: new Response(
        empty ? null : (Readable.toWeb(answer) as ReadableStream),
        { status, headers: responseHeaders }
      ),
    }
  }
  throw new Error('Too many redirects')
}

/**
 * Take a picture of a web page
 *
 * @returns the path of a PNG file
 */
export async function captureWebPage(address: string): Promise<string> {
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), TIMEOUT)
  const ses = session.fromPartition(`capture-${crypto.randomUUID()}`, {
    cache: false,
  })
  // Everything goes through requestPublic. Nothing gets out another way.
  // Without the bypass rule, web sockets could still reach this computer.
  await ses.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'not-existing-proxy:80',
    proxyBypassRules: '<-loopback>',
  })
  ses.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', event => event.preventDefault())
  const handle = async (request: Request) => {
    try {
      return (await requestPublic(request, abort.signal)).response
    } catch (error) {
      log.info('blocked or failed', request.url, error)
      return new Response(null, { status: 502 })
    }
  }
  ses.protocol.handle('http', handle)
  ses.protocol.handle('https', handle)

  const window = new BrowserWindow({
    ...SIZE,
    show: false,
    webPreferences: {
      session: ses,
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      disableDialogs: true,
      webgl: false,
      spellcheck: false,
    },
  })
  try {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.setAudioMuted(true)
    window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')

    // Ask first, for the error and for the address after redirects
    const { url, response } = await requestPublic(
      new Request(
        /^[a-z]+:\/\//i.test(address) ? address : `https://${address}`
      ),
      abort.signal
    )
    await response.body?.cancel()

    await Promise.race([
      window.loadURL(url),
      new Promise((_resolve, reject) =>
        abort.signal.addEventListener('abort', () =>
          reject(new Error('The page took too long'))
        )
      ),
    ])
    await new Promise(resolve => setTimeout(resolve, SETTLE))
    const image = await window.webContents.capturePage()
    if (image.isEmpty()) throw new Error('The picture is empty')

    mkdirSync(getDraftTempDir(), { recursive: true })
    const path = join(getDraftTempDir(), `page-${crypto.randomUUID()}.png`)
    await writeFile(path, image.toPNG())
    return path
  } finally {
    clearTimeout(timeout)
    abort.abort()
    window.destroy()
  }
}
