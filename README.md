<h1 align="center">Solana Token Holders: Get Every Holder of Any SPL or Token-2022 Token</h1>

<p align="center">
  <b>Holder count, top holders, concentration and a CSV of every wallet, for any Solana token, in one command.</b><br>
  <sub>A small TypeScript and Python tool that lists the holders of an SPL Token or Token-2022 mint with one filtered <code>getProgramAccounts</code> call, merges token accounts by owner wallet, and reports the top 1, 10, 50 and 100 holders' share of supply. No dependencies, no indexer, no paid API. From <a href="https://nolimitnodes.com">NoLimitNodes</a>, with code snippets on <a href="https://nolimitnodes.com/academy/snippets">NoLimitNodes Academy</a>.</sub>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square"></a>
  <a href="#quickstart-python"><img alt="Python" src="https://img.shields.io/badge/language-Python-blue?style=flat-square"></a>
  <a href="#quickstart-typescript"><img alt="TypeScript" src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat-square"></a>
  <a href="#run-the-tests"><img alt="21 tests" src="https://img.shields.io/badge/tests-21-green?style=flat-square"></a>
  <a href="#how-it-works"><img alt="SPL and Token-2022" src="https://img.shields.io/badge/tokens-SPL%20%7C%20Token--2022-green?style=flat-square"></a>
  <a href="https://nolimitnodes.com"><img alt="Powered by NoLimitNodes" src="https://img.shields.io/badge/powered%20by-NoLimitNodes-FBDE00?style=flat-square&labelColor=000000"></a>
  <a href="https://solana.com"><img alt="Solana" src="https://img.shields.io/badge/chain-solana-9945FF?style=flat-square"></a>
</p>

<p align="center">
  <a href="#quickstart-python">Quickstart</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#use-it-in-your-own-code">Use in your code</a> ·
  <a href="#big-tokens">Big tokens</a> ·
  <a href="#faq">FAQ</a>
</p>

---

## What this is

Solana has no `getTokenHolders` RPC method. Holders live in token accounts, one per wallet per mint, owned by the Token program or Token-2022. To list them you ask the RPC for every token account whose mint field matches, then add up the balances per owner. This repo does exactly that, efficiently, and prints the result:

```
$ python3 python/holders.py 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU --top 5

fetched 198,636 token accounts in 10.7s

Mint      7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU (SPL Token, 9 decimals)
Supply    5,736,218,507.8514
Holders   89,036 wallets with a balance (198,636 token accounts)
Top 1     12.2% of supply
Top 10    42.22%    Top 50 64.77%    Top 100 72.12%

   #  Owner                                                         Amount   % supply
   1  SamotoLyMemeKovenkooooooooooooooooooooooooo         700,000,086.7828    12.203%
   2  EFE3j1pcSP1paUzA86zW7989ZjsFP2J7ginyUqo4ewqR        310,082,688.2184     5.406%
   3  BurnAirdropSamooooooooooooooooooooooooooooon             289,780,000     5.052%
   4  JD2yM9QMWmkVWAcBW4AAF5m9xAS55yak2Yi67S5n16ho             223,550,651     3.897%
   5  6LY1JzAFVZsP2a2xKrtU6znQMQ5h4i7tocWdgrkZzkzF        171,318,600.3281     2.987%
```

*Real output for SAMO on 2026-12-04, from the free public endpoint.*

**If you've been looking for any of these, you're in the right place:**

- How to **get all holders of a Solana token**
- A **Solana token holder count** that matches the chain, not an explorer's cache
- **Top holders** and **holder concentration** of a token
- Exporting **Solana token holders to CSV** (for an airdrop or snapshot)
- **`getProgramAccounts` filters** for token accounts: `memcmp` on the mint and `dataSize: 165`
- **Token-2022 holders**, where accounts are longer than 165 bytes

## Who this is for

- **Traders and analysts** checking whether a few wallets own most of a token before buying
- **Projects** taking a holder snapshot for an airdrop, a whitelist or rewards
- **Bot and dashboard developers** who need holder data without paying for an indexer
- **Developers learning `getProgramAccounts`** who want a real, tested example

## Quickstart: Python

Python 3.9+, standard library only.

```bash
git clone https://github.com/no-limit-nodes/solana-token-holders.git
cd solana-token-holders

python3 python/holders.py <MINT>                          # summary and top 20 holders
python3 python/holders.py <MINT> --top 100 --csv holders.csv
python3 python/holders.py <MINT> --json                   # machine-readable
```

With no key it uses the public endpoint `https://api.mainnet.solana.com`, which handles small and mid-sized tokens (SAMO's 198,636 token accounts took 11 seconds). For big tokens or regular use, use your own endpoint:

```bash
export NLN_API_KEY=your-api-key   # 5-day free Pro trial at app.nolimitnodes.com/register
python3 python/holders.py <MINT>
```

`NLN_RPC_URL` defaults to `https://rpc.mainnet.solana.nolimitnodes.com`, and the key goes in the `x-api-key` header. To use any other RPC, pass `--rpc <url>`.

## Quickstart: TypeScript

Node 22+, no runtime dependencies.

```bash
npm install                       # dev tools only: tsx and typescript
npx tsx src/holders.ts <MINT>
npx tsx src/holders.ts <MINT> --top 100 --csv holders.csv
```

Same flags and same output as the Python version. Both write byte-identical CSV files for the same token.

### All options

| Flag | Default | What it does |
|---|---|---|
| `--top N` | 20 | Rows to print |
| `--csv FILE` | off | Write every holder: `rank, owner, amount_raw, amount, share_pct, token_accounts` |
| `--json` | off | Print JSON: mint, supply, holder count, concentration and the top N |
| `--largest` | off | Quick mode: only the 20 largest token accounts, via `getTokenLargestAccounts`. Needs an RPC that serves it (public endpoints refuse it) |
| `--include-zero` | off | Keep wallets whose token account is empty |
| `--rpc URL` | `NLN_RPC_URL` or public | RPC endpoint to use |

## How it works

| Step | RPC method | What it does |
|---|---|---|
| 1 | `getAccountInfo` | Checks the address is a mint and reads which program owns it: Token or Token-2022 |
| 2 | `getTokenSupply` | Reads supply and decimals |
| 3 | `getProgramAccounts` | Fetches every token account of the mint, but only 40 bytes of each |
| 4 | (local) | Adds up balances per owner wallet, drops empty ones, sorts largest first |

The heart of it is one `getProgramAccounts` call:

```json
{
  "method": "getProgramAccounts",
  "params": ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", {
    "encoding": "base64",
    "dataSlice": { "offset": 32, "length": 40 },
    "filters": [
      { "dataSize": 165 },
      { "memcmp": { "offset": 0, "bytes": "<MINT>" } }
    ]
  }]
}
```

- **`memcmp` at offset 0** keeps only accounts whose first 32 bytes, the mint, match.
- **`dataSize: 165`** is the size of an SPL token account. Token-2022 accounts with extensions are longer (170 bytes is common), so for Token-2022 the tool uses only the `memcmp` filter.
- **`dataSlice` 32..72** returns just the owner (bytes 32–63) and the amount (bytes 64–71, a little-endian u64). That halves the response: SAMO's holder list is 56 MB this way and 107 MB as `jsonParsed`.

A wallet can hold the same token in more than one token account. The tool merges them and shows `(N accounts)` next to such wallets.

## Use it in your own code

Python, from the `python/` folder:

```python
from holders import endpoint, mint_info, fetch_accounts, aggregate, concentration

url, headers = endpoint()                       # NLN_API_KEY, or the public endpoint
info = mint_info(url, headers, MINT)            # program, decimals, supply
rows = aggregate(fetch_accounts(url, headers, info["program"], MINT))
print(len(rows), "holders", concentration(rows, info["supply"]))
```

TypeScript:

```ts
import { endpoint, mintInfo, fetchAccounts, aggregate, concentration } from './src/holders.ts'

const [url, headers] = endpoint()
const info = await mintInfo(url, headers, MINT)
const rows = aggregate(await fetchAccounts(url, headers, info.program, MINT))
console.log(rows.length, 'holders', concentration(rows, info.supply))
```

Amounts are integers (`int` in Python, `bigint` in TypeScript), so nothing is lost to floating point.

## Big tokens

Every token account costs about 280 bytes of response, even with `dataSlice`. That means:

| Token accounts | Response | Public endpoint |
|---|---|---|
| Under 50,000 | under 15 MB | Fine |
| ~200,000 (SAMO) | 56 MB | Works, about 11 s. Counts against its limit of 100 MB per 30 s |
| Millions (USDC, BONK) | hundreds of MB to GB | Not practical. Use a private RPC with more memory, or `--largest` for just the top accounts |

Other free endpoints are stricter: in our tests PublicNode returned 403 for `getProgramAccounts`, Tatum said paid plans only, and LeoRPC said "Too many accounts requested". See [solana-rpc-endpoints](https://github.com/no-limit-nodes/solana-rpc-endpoints) for the full comparison.

## When things go wrong

| Message | Cause | Fix |
|---|---|---|
| `is not a valid Solana address` | Typo in the mint | Copy it again from an explorer |
| `is not a token mint (owner ...)` | You passed a wallet or token account, not the mint | Use the mint address |
| `getProgramAccounts: HTTP 403` | The endpoint blocks it for token programs | Set `NLN_API_KEY`, or use the public endpoint for small tokens |
| `getProgramAccounts: HTTP 429` or a timeout | The token is too big for that endpoint | Use a private RPC, or `--largest` |
| `getTokenLargestAccounts: HTTP 429 Too many requests for a specific RPC call` | Public endpoints refuse this method | Set `NLN_API_KEY`, or drop `--largest` |

## Run the tests

Both suites run offline against a local mock RPC server.

```bash
python3 -m unittest discover -s python   # 11 tests
npm test                                 # 10 tests
```

## Repo layout

```
solana-token-holders/
├── python/
│   ├── holders.py          The tool, standard library only
│   └── test_holders.py     Offline tests
├── src/holders.ts          The tool for Node 22+, no dependencies
└── tests/holders.test.ts   Offline tests
```

## FAQ

<details>
<summary><b>How do I get all holders of a Solana token?</b></summary>

Call `getProgramAccounts` on the token's program (Token or Token-2022) with a `memcmp` filter on the mint at offset 0, then add up the amounts per owner. That is what this tool does: `python3 python/holders.py <MINT>`.
</details>

<details>
<summary><b>Why is my holder count different from Solscan or Birdeye?</b></summary>

Explorers count in different ways. Some count token accounts instead of wallets, some include empty accounts, and most update on a delay. This tool counts owner wallets with a non-zero balance, at `confirmed` commitment, right now. `--include-zero` adds the empty ones.
</details>

<details>
<summary><b>Why is a liquidity pool or "bonding curve" one of the top holders?</b></summary>

Pools, bonding curves, vesting contracts and exchanges hold tokens in accounts owned by a program address (a PDA) or a hot wallet. They count as holders on-chain. Check the top addresses on an explorer before reading concentration as risk.
</details>

<details>
<summary><b>Does it work for Token-2022 tokens?</b></summary>

Yes. It detects the program from the mint's owner. Token-2022 accounts carry extensions and are often 170 bytes or more, so the tool filters on the mint only, without `dataSize`. The owner and amount sit at the same offsets in both programs.
</details>

<details>
<summary><b>Can I get the holders at a past date or slot?</b></summary>

No. `getProgramAccounts` returns the current state only. For a snapshot, run the tool at the moment you need and keep the CSV. For history, you need an indexer or archived data.
</details>

<details>
<summary><b>How do I export Solana token holders for an airdrop?</b></summary>

`python3 python/holders.py <MINT> --csv holders.csv` writes every wallet with its raw and decimal amount and share of supply. Remove pools and program addresses from the list before you send anything.
</details>

<details>
<summary><b>How many requests does it make?</b></summary>

Three: `getAccountInfo`, `getTokenSupply` and one `getProgramAccounts`. Quick mode (`--largest`) makes four: `getAccountInfo`, `getTokenSupply`, `getTokenLargestAccounts` and `getMultipleAccounts`.
</details>

## Learn more on NoLimitNodes Academy

- [Solana RPC snippets](https://nolimitnodes.com/academy/snippets). Copy-paste RPC calls for balances, slots and history.
- [What is a Solana RPC node?](https://nolimitnodes.com/academy/what-is-a-solana-rpc-node). What serves `getProgramAccounts`, and public versus private endpoints.
- [Solana RPC 429 rate limits](https://nolimitnodes.com/academy/solana-rpc-429-rate-limits). Why big queries get throttled.
- [Solana AMM pool types: Raydium, Orca, Meteora, PumpSwap](https://nolimitnodes.com/academy/solana-amm-pool-types-raydium-orca-meteora-pumpswap). Why pools appear as top holders.
- [NoLimitNodes Academy](https://nolimitnodes.com/academy). The full set of guides and workbooks.

## Contributing

Issues and pull requests are welcome. Run both test suites before opening a pull request, and keep the Python and TypeScript versions producing the same CSV.

## License

Released under the [MIT License](./LICENSE).

## Related resources

- [NoLimitNodes Solana RPC nodes](https://nolimitnodes.com/products/rpc-nodes) and the [RPC quickstart](https://nolimitnodes.com/docs/quickstarts/rpc)
- [solana-token-risk-scanner](https://github.com/no-limit-nodes/solana-token-risk-scanner): check mint authority, freeze authority and risky Token-2022 extensions before you buy
- [solana-rpc-endpoints](https://github.com/no-limit-nodes/solana-rpc-endpoints): which free Solana RPC endpoints serve `getProgramAccounts`
- [rpcx-examples](https://github.com/no-limit-nodes/rpcx-examples): custom read-only RPC methods, including token holdings for many wallets in one call
- [`getProgramAccounts` (official docs)](https://solana.com/docs/rpc/http/getprogramaccounts)
- [Token accounts (official docs)](https://solana.com/docs/tokens)

## Related repositories

More open-source tools from NoLimitNodes:

- [solana-rpc-endpoints](https://github.com/no-limit-nodes/solana-rpc-endpoints): Free Solana RPC endpoints, tested for latency, slot lag and method support
- [solana-rpc-snippets](https://github.com/no-limit-nodes/solana-rpc-snippets): Copy-paste Solana RPC API snippets in curl, TypeScript, JavaScript and Python
- [solana-rpc-benchmark](https://github.com/no-limit-nodes/solana-rpc-benchmark): Benchmark latency, error rate and slot lag across Solana RPC endpoints
- [helius-rpc-alternative](https://github.com/no-limit-nodes/helius-rpc-alternative): Migration kit for moving a codebase to another Solana RPC endpoint
- [send-solana-transactions-that-land](https://github.com/no-limit-nodes/send-solana-transactions-that-land): Send Solana transactions with the right blockhash, compute limit and priority fee
- [solana-priority-fee-api](https://github.com/no-limit-nodes/solana-priority-fee-api): Live Solana priority fee and tip estimates
- [rpcx-examples](https://github.com/no-limit-nodes/rpcx-examples): Custom read-only Solana RPC methods for many wallets in one call

See [all NoLimitNodes repositories](https://github.com/no-limit-nodes).

---

<p align="center">
  <b>Holder data for tokens of any size.</b><br>
  <a href="https://app.nolimitnodes.com/register">Register, get a 5-day free Pro trial, grab your API key →</a>
</p>
