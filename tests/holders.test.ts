import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  NLN_RPC, PUBLIC_RPC, TOKEN_2022, TOKEN_PROGRAM, aggregate, b58decode, b58encode, concentration, endpoint, fetchAccounts,
  holderFilters, isPubkey, largest, mintInfo, parseSlice, report, sharePct6, toCsv, toDecimal, ui,
} from '../src/holders.ts'

const MINT = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const A = b58encode(new Uint8Array(32).fill(1))
const B = b58encode(new Uint8Array(32).fill(2))
const slice = (owner: string, amount: bigint) => {
  const buf = Buffer.alloc(40)
  Buffer.from(b58decode(owner)).copy(buf, 0)
  buf.writeBigUInt64LE(amount, 32)
  return buf.toString('base64')
}

let server: Server
let url = ''
let lastFilters: unknown[] = []

before(async () => {
  // Answers like a mainnet RPC for one SPL mint with token accounts acct1..acct4 (A owns three, one empty).
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const { method: m, params: p } = JSON.parse(body)
      let result: unknown = null
      if (m === 'getAccountInfo') result = { value: { owner: p[0] === MINT ? TOKEN_PROGRAM : '11111111111111111111111111111111', data: ['', 'base64'] } }
      else if (m === 'getTokenSupply') result = { value: { amount: '1000000000', decimals: 6 } }
      else if (m === 'getProgramAccounts') {
        lastFilters = p[1].filters
        result = [['acct1', A, 300_000_000n], ['acct2', B, 500_000_000n], ['acct3', A, 0n], ['acct4', A, 100_000_000n]]
          .map(([k, o, a]) => ({ pubkey: k, account: { data: [slice(o as string, a as bigint), 'base64'] } }))
      } else if (m === 'getTokenLargestAccounts') result = { value: [{ address: 'acct2', amount: '500000000' }, { address: 'acct1', amount: '300000000' }] }
      else if (m === 'getMultipleAccounts') {
        const owners: Record<string, string> = { acct1: A, acct2: B }
        result = { value: p[0].map((x: string) => ({ data: { parsed: { info: { owner: owners[x] } } } })) }
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
after(() => server.close())

test('base58', () => {
  assert.equal(b58encode(new Uint8Array(32)), '1'.repeat(32))
  assert.equal(b58encode(b58decode(MINT)), MINT)
  assert.equal(b58encode(b58decode(TOKEN_2022)), TOKEN_2022)
  assert.ok(isPubkey(MINT))
  assert.ok(!isPubkey('notamint'))
  assert.ok(!isPubkey(MINT + 'x'))
  assert.ok(!isPubkey('0OIl'.repeat(8)))
})

test('parseSlice reads owner and u64 amount', () => {
  assert.deepEqual(parseSlice(slice(A, 2n ** 64n - 1n)), [A, 2n ** 64n - 1n])
})

test('filters: dataSize only for the Token program', () => {
  assert.deepEqual(holderFilters(TOKEN_PROGRAM, MINT), [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: MINT } }])
  assert.deepEqual(holderFilters(TOKEN_2022, MINT), [{ memcmp: { offset: 0, bytes: MINT } }])
})

test('aggregate merges owners, drops empty wallets and sorts', () => {
  const rows = aggregate([['a1', A, 5n], ['b1', B, 7n], ['a2', A, 3n], ['c1', 'C', 0n]])
  assert.deepEqual(rows.map((r) => [r.owner, r.amount, r.accounts]), [[A, 8n, ['a1', 'a2']], [B, 7n, ['b1']]])
  assert.equal(aggregate([['c1', 'C', 0n]], true).length, 1)
})

test('amount formatting matches the Python version', () => {
  assert.equal(ui(700000086782832607n, 9), '700,000,086.7828')
  assert.equal(ui(289780000000003500n, 9), '289,780,000')
  assert.equal(ui(15n, 0), '15')
  assert.equal(ui(123456789n, 6), '123.4568')
  assert.equal(toDecimal(289780000000003500n, 9), '289780000.0000035')
  assert.equal(toDecimal(5n, 9), '0.000000005')
  assert.equal(toDecimal(1000n, 0), '1000')
})

test('share and concentration', () => {
  assert.equal(sharePct6(1n, 3n), '33.333333')
  assert.equal(sharePct6(2n, 3n), '66.666667')
  assert.equal(sharePct6(5n, 0n), '0.000000')
  const c = concentration([{ owner: 'a', amount: 50n, accounts: [] }, { owner: 'b', amount: 30n, accounts: [] },
    { owner: 'c', amount: 20n, accounts: [] }], 200n)
  assert.deepEqual([c.top1_pct, c.top10_pct, c.held_pct], [25, 50, 50])
})

test('endpoint choice', () => {
  assert.deepEqual(endpoint(null, {}), [PUBLIC_RPC, {}])
  assert.deepEqual(endpoint(null, { NLN_API_KEY: 'k' }), [NLN_RPC, { 'x-api-key': 'k' }])
  assert.deepEqual(endpoint(null, { NLN_API_KEY: 'k', NLN_RPC_URL: 'https://x' }), ['https://x', { 'x-api-key': 'k' }])
  assert.deepEqual(endpoint('https://mine', { NLN_API_KEY: 'k' }), ['https://mine', {}])
})

test('full flow against a mock RPC', async () => {
  const info = await mintInfo(url, {}, MINT)
  assert.deepEqual(info, { mint: MINT, program: TOKEN_PROGRAM, decimals: 6, supply: 1_000_000_000n })
  const accounts = await fetchAccounts(url, {}, info.program, MINT)
  assert.deepEqual(lastFilters[0], { dataSize: 165 })
  const rows = aggregate(accounts)
  assert.deepEqual(rows.map((r) => [r.owner, r.amount]), [[B, 500_000_000n], [A, 400_000_000n]])
  const text = report(info, rows, accounts.length, 20, false)
  assert.ok(text.includes('Holders   2 wallets with a balance (4 token accounts)'))
  assert.ok(text.includes('(3 accounts)'))
  assert.equal(toCsv(rows, info).split('\n')[1], `1,${B},500000000,500,50.000000,1`)
})

test('largest against a mock RPC', async () => {
  const rows = await largest(url, {}, MINT)
  assert.deepEqual(rows.map((r) => [r.owner, r.amount]), [[B, 500_000_000n], [A, 300_000_000n]])
})

test('not a mint', async () => {
  await assert.rejects(mintInfo(url, {}, '11111111111111111111111111111111'), /not a token mint/)
})
