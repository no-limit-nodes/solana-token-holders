/**
 * Solana token holders: every holder of an SPL or Token-2022 mint, with top holders and concentration.
 * No dependencies: Node 22+ (built-in fetch).
 *
 *   npx tsx src/holders.ts <MINT>                       summary and top 20 holders
 *   npx tsx src/holders.ts <MINT> --top 100 --csv holders.csv
 *   npx tsx src/holders.ts <MINT> --largest             quick: top 20 accounts only
 *   npx tsx src/holders.ts <MINT> --json
 *
 * RPC: NLN_RPC_URL + NLN_API_KEY (NoLimitNodes), or --rpc URL. Without a key it falls back to the
 * public mainnet endpoint, which is fine for small tokens and rate-limited for big ones.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const NLN_RPC = 'https://rpc.mainnet.solana.nolimitnodes.com'
export const PUBLIC_RPC = 'https://api.mainnet.solana.com'
const ACCOUNT_SIZE = 165 // an SPL token account; Token-2022 accounts with extensions are longer
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/* ---------------------------------------------------------------- base58 */

export function b58encode(b: Uint8Array): string {
  let n = 0n
  for (const x of b) n = (n << 8n) | BigInt(x)
  let out = ''
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n }
  let zeros = 0
  while (zeros < b.length && b[zeros] === 0) zeros++
  return '1'.repeat(zeros) + out
}

export function b58decode(s: string): Uint8Array {
  let n = 0n
  for (const ch of s) {
    const i = B58.indexOf(ch)
    if (i < 0) throw new Error(`invalid base58 character ${ch}`)
    n = n * 58n + BigInt(i)
  }
  const bytes: number[] = []
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n }
  let zeros = 0
  while (zeros < s.length && s[zeros] === '1') zeros++
  return Uint8Array.from([...new Array(zeros).fill(0), ...bytes])
}

export function isPubkey(s: string): boolean {
  try { return b58decode(s).length === 32 } catch { return false }
}

/* ---------------------------------------------------------------- RPC */

export class RpcError extends Error {}

export function endpoint(rpcUrl?: string | null, env: Record<string, string | undefined> = process.env):
  [string, Record<string, string>] {
  if (rpcUrl) return [rpcUrl, {}]
  const key = env.NLN_API_KEY
  if (key) return [env.NLN_RPC_URL ?? NLN_RPC, { 'x-api-key': key }]
  return [PUBLIC_RPC, {}]
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function rpc<T = any>(url: string, headers: Record<string, string>, method: string, params: unknown[],
  timeoutMs = 300_000, retries = 3): Promise<T> {
  for (let attempt = 0; attempt < retries; attempt++) {
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'solana-token-holders/1.0', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new RpcError(`${method}: ${String((e as Error).cause ?? (e as Error).message)}`)
    }
    const text = await res.text()
    if (res.status === 429 && attempt + 1 < retries) {
      await sleep(1000 * (Number(res.headers.get('retry-after')) || 2 * (attempt + 1)))
      continue
    }
    if (!res.ok) throw new RpcError(`${method}: HTTP ${res.status} ${text.slice(0, 300).trim()}`)
    const data = JSON.parse(text)
    if (data.error) throw new RpcError(`${method}: ${data.error.message ?? JSON.stringify(data.error)}`)
    return data.result as T
  }
  throw new RpcError(`${method}: rate-limited`)
}

/* ---------------------------------------------------------------- holders */

export type MintInfo = { mint: string; program: string; decimals: number; supply: bigint }
export type Holder = { owner: string; amount: bigint; accounts: string[] }

export async function mintInfo(url: string, headers: Record<string, string>, mint: string): Promise<MintInfo> {
  const acc = await rpc(url, headers, 'getAccountInfo', [mint, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }])
  const value = acc?.value
  if (!value) throw new RpcError(`${mint} does not exist on this cluster`)
  if (value.owner !== TOKEN_PROGRAM && value.owner !== TOKEN_2022) throw new RpcError(`${mint} is not a token mint (owner ${value.owner})`)
  const supply = (await rpc(url, headers, 'getTokenSupply', [mint])).value
  return { mint, program: value.owner, decimals: supply.decimals, supply: BigInt(supply.amount) }
}

export function holderFilters(program: string, mint: string): object[] {
  const f = [{ memcmp: { offset: 0, bytes: mint } }]
  // Token program accounts are always 165 bytes. Token-2022 accounts vary with extensions, so no size filter.
  return program === TOKEN_PROGRAM ? [{ dataSize: ACCOUNT_SIZE }, ...f] : f
}

/** dataSlice offset 32, length 40 = owner (32 bytes) + amount (u64 little-endian). */
export function parseSlice(b64: string): [string, bigint] {
  const raw = Buffer.from(b64, 'base64')
  return [b58encode(raw.subarray(0, 32)), raw.readBigUInt64LE(32)]
}

export async function fetchAccounts(url: string, headers: Record<string, string>, program: string, mint: string):
  Promise<[string, string, bigint][]> {
  const res = await rpc<{ pubkey: string; account: { data: [string, string] } }[]>(url, headers, 'getProgramAccounts', [program, {
    encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 32, length: 40 }, filters: holderFilters(program, mint) }])
  return res.map((item) => { const [owner, amount] = parseSlice(item.account.data[0]); return [item.pubkey, owner, amount] })
}

/** One row per owner wallet (an owner can hold several token accounts of the same mint), largest first. */
export function aggregate(accounts: [string, string, bigint][], includeZero = false): Holder[] {
  const byOwner = new Map<string, Holder>()
  for (const [acct, owner, amount] of accounts) {
    const h = byOwner.get(owner) ?? { owner, amount: 0n, accounts: [] }
    h.amount += amount
    h.accounts.push(acct)
    byOwner.set(owner, h)
  }
  return [...byOwner.values()]
    .filter((h) => includeZero || h.amount > 0n)
    .sort((a, b) => (a.amount === b.amount ? (a.owner < b.owner ? -1 : 1) : a.amount > b.amount ? -1 : 1))
}

/** Exact decimal string of a raw amount. */
export function toDecimal(amount: bigint, decimals: number): string {
  if (decimals === 0) return amount.toString()
  const s = amount.toString().padStart(decimals + 1, '0')
  const frac = s.slice(-decimals).replace(/0+$/, '')
  return s.slice(0, -decimals) + (frac ? `.${frac}` : '')
}

/** Human amount: grouped integer part, at most 4 decimals (rounded half up), trailing zeros dropped. */
export function ui(amount: bigint, decimals: number): string {
  const keep = Math.min(decimals, 4)
  const scale = 10n ** BigInt(decimals - keep)
  const q = (amount + scale / 2n) / scale // amount in units of 10^-keep
  const unit = 10n ** BigInt(keep)
  const int = (q / unit).toLocaleString('en-US')
  const frac = keep ? (q % unit).toString().padStart(keep, '0').replace(/0+$/, '') : ''
  return frac ? `${int}.${frac}` : int
}

/** Share of supply in percent with exactly 6 decimals, rounded half up, using integers only. */
export function sharePct6(amount: bigint, supply: bigint): string {
  if (!supply) return '0.000000'
  const q = (amount * 100n * 1_000_000n * 2n + supply) / (2n * supply)
  return `${q / 1_000_000n}.${(q % 1_000_000n).toString().padStart(6, '0')}`
}

export function share(amount: bigint, supply: bigint): number {
  return supply ? Number((amount * 100_000_000n) / supply) / 1_000_000 : 0
}

export function concentration(rows: Holder[], supply: bigint): Record<string, number> {
  const out: Record<string, number> = {}
  for (const n of [1, 10, 50, 100]) {
    const top = rows.slice(0, n).reduce((s, r) => s + r.amount, 0n)
    out[`top${n}_pct`] = Math.round(share(top, supply) * 100) / 100
  }
  out.held_pct = Math.round(share(rows.reduce((s, r) => s + r.amount, 0n), supply) * 100) / 100
  return out
}

/** Quick mode: the 20 largest token accounts and their owners. Needs an RPC that serves getTokenLargestAccounts. */
export async function largest(url: string, headers: Record<string, string>, mint: string): Promise<Holder[]> {
  const top = (await rpc(url, headers, 'getTokenLargestAccounts', [mint])).value as { address: string; amount: string }[]
  if (!top.length) return []
  const infos = (await rpc(url, headers, 'getMultipleAccounts', [top.map((t) => t.address), { encoding: 'jsonParsed' }])).value
  const rows = new Map<string, Holder>()
  top.forEach((t, i) => {
    const owner: string = infos[i]?.data?.parsed?.info?.owner ?? '?'
    const h = rows.get(owner) ?? { owner, amount: 0n, accounts: [] }
    h.amount += BigInt(t.amount)
    h.accounts.push(t.address)
    rows.set(owner, h)
  })
  return [...rows.values()].sort((a, b) => (a.amount > b.amount ? -1 : 1))
}

/* ---------------------------------------------------------------- output */

export function toCsv(rows: Holder[], info: MintInfo): string {
  const lines = ['rank,owner,amount_raw,amount,share_pct,token_accounts']
  rows.forEach((r, i) => lines.push([i + 1, r.owner, r.amount, toDecimal(r.amount, info.decimals),
    sharePct6(r.amount, info.supply), r.accounts.length].join(',')))
  return lines.join('\n') + '\n'
}

export function report(info: MintInfo, rows: Holder[], nAccounts: number | null, top: number, quick: boolean): string {
  const d = info.decimals
  const prog = info.program === TOKEN_2022 ? 'Token-2022' : 'SPL Token'
  const lines = [`Mint      ${info.mint} (${prog}, ${d} decimals)`, `Supply    ${ui(info.supply, d)}`]
  if (quick) lines.push('Mode      --largest: the 20 largest token accounts only, not every holder')
  else {
    const c = concentration(rows, info.supply)
    lines.push(`Holders   ${rows.length.toLocaleString('en-US')} wallets with a balance (${nAccounts!.toLocaleString('en-US')} token accounts)`,
      `Top 1     ${c.top1_pct}% of supply`,
      `Top 10    ${c.top10_pct}%    Top 50 ${c.top50_pct}%    Top 100 ${c.top100_pct}%`)
  }
  lines.push('', `${'#'.padStart(4)}  ${'Owner'.padEnd(44)}  ${'Amount'.padStart(22)}  ${'% supply'.padStart(9)}`)
  rows.slice(0, top).forEach((r, i) => {
    const extra = r.accounts.length > 1 ? `  (${r.accounts.length} accounts)` : ''
    lines.push(`${String(i + 1).padStart(4)}  ${r.owner.padEnd(44)}  ${ui(r.amount, d).padStart(22)}  ${share(r.amount, info.supply).toFixed(3).padStart(8)}%${extra}`)
  })
  return lines.join('\n')
}

/* ---------------------------------------------------------------- CLI */

function parseArgs(argv: string[]) {
  const a = { mint: '', top: 20, csv: null as string | null, json: false, largest: false, includeZero: false, rpc: null as string | null }
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i]
    if (f === '--top') a.top = Number(argv[++i])
    else if (f === '--csv') a.csv = argv[++i]
    else if (f === '--json') a.json = true
    else if (f === '--largest') a.largest = true
    else if (f === '--include-zero') a.includeZero = true
    else if (f === '--rpc') a.rpc = argv[++i]
    else if (f.startsWith('--')) throw new Error(`unknown flag ${f}`)
    else a.mint = f
  }
  return a
}

async function main() {
  const a = parseArgs(process.argv.slice(2))
  if (!isPubkey(a.mint)) { console.error(`error: ${a.mint || '(none)'} is not a valid Solana address`); process.exitCode = 2; return }
  const [url, headers] = endpoint(a.rpc)
  if (url === PUBLIC_RPC) console.error('note: no NLN_API_KEY set, using the public endpoint (rate-limited; fine for small tokens)\n')
  let info: MintInfo, rows: Holder[], nAccounts: number | null = null
  try {
    info = await mintInfo(url, headers, a.mint)
    if (a.largest) rows = await largest(url, headers, a.mint)
    else {
      const t0 = performance.now()
      const accounts = await fetchAccounts(url, headers, info.program, a.mint)
      nAccounts = accounts.length
      rows = aggregate(accounts, a.includeZero)
      console.error(`fetched ${nAccounts.toLocaleString('en-US')} token accounts in ${((performance.now() - t0) / 1000).toFixed(1)}s\n`)
    }
  } catch (e) {
    const m = (e as Error).message
    console.error(`error: ${m}`)
    if (m.includes('getProgramAccounts')) console.error('This endpoint does not serve getProgramAccounts for token programs. Use an RPC that does (set NLN_API_KEY), or the public endpoint for small tokens.')
    if (m.includes('getTokenLargestAccounts')) console.error('Public endpoints refuse getTokenLargestAccounts. Set NLN_API_KEY, or drop --largest to list every holder with getProgramAccounts.')
    process.exitCode = 1
    return
  }
  if (a.csv) { writeFileSync(a.csv, toCsv(rows, info)); console.error(`wrote ${rows.length.toLocaleString('en-US')} rows to ${a.csv}`) }
  if (a.json) {
    console.log(JSON.stringify({
      ...info, supply: info.supply.toString(), holders: rows.length, token_accounts: nAccounts,
      ...(a.largest ? {} : concentration(rows, info.supply)),
      top: rows.slice(0, a.top).map((r, i) => ({ rank: i + 1, owner: r.owner, amount: r.amount.toString(),
        share_pct: Math.round(share(r.amount, info.supply) * 1e6) / 1e6, token_accounts: r.accounts })),
    }, null, 2))
  } else console.log(report(info, rows, nAccounts, a.top, a.largest))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
