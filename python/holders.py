#!/usr/bin/env python3
"""Solana token holders: every holder of an SPL or Token-2022 mint, with top holders and concentration.

Standard library only (Python 3.9+).

  python3 python/holders.py <MINT>                  # summary and top 20 holders
  python3 python/holders.py <MINT> --top 100 --csv holders.csv
  python3 python/holders.py <MINT> --largest        # quick: top 20 accounts only, works on any token size
  python3 python/holders.py <MINT> --json

RPC: NLN_RPC_URL + NLN_API_KEY (NoLimitNodes), or --rpc URL. Without a key it falls back to the
public mainnet endpoint, which is fine for small tokens and rate-limited for big ones.
"""
from __future__ import annotations

import argparse
import base64
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.request

TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
NLN_RPC = "https://rpc.mainnet.solana.nolimitnodes.com"
PUBLIC_RPC = "https://api.mainnet.solana.com"
ACCOUNT_SIZE = 165  # an SPL token account; Token-2022 accounts with extensions are longer
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


# ---------------------------------------------------------------- base58

def b58encode(b: bytes) -> str:
    n = int.from_bytes(b, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + out


def b58decode(s: str) -> bytes:
    n = 0
    for ch in s:
        n = n * 58 + B58.index(ch)
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    return b"\0" * (len(s) - len(s.lstrip("1"))) + body


def is_pubkey(s: str) -> bool:
    try:
        return len(b58decode(s)) == 32
    except ValueError:
        return False


# ---------------------------------------------------------------- RPC

class RpcError(Exception):
    pass


def endpoint(rpc_url: str | None = None, env: dict | None = None) -> tuple[str, dict]:
    env = os.environ if env is None else env
    if rpc_url:
        return rpc_url, {}
    key = env.get("NLN_API_KEY")
    if key:
        return env.get("NLN_RPC_URL", NLN_RPC), {"x-api-key": key}
    return PUBLIC_RPC, {}


def rpc(url: str, headers: dict, method: str, params: list, timeout: float = 300, retries: int = 3):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for attempt in range(retries):
        req = urllib.request.Request(url, body, {"Content-Type": "application/json",
                                                 "User-Agent": "solana-token-holders/1.0", **headers})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.load(resp)
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")[:300]
            if e.code == 429 and attempt + 1 < retries:
                time.sleep(float(e.headers.get("Retry-After") or 2 * (attempt + 1)))
                continue
            raise RpcError(f"{method}: HTTP {e.code} {text.strip()}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            raise RpcError(f"{method}: {getattr(e, 'reason', e)}") from None
        if "error" in data:
            err = data["error"]
            raise RpcError(f"{method}: {err.get('message', err) if isinstance(err, dict) else err}")
        return data["result"]
    raise RpcError(f"{method}: rate-limited")


# ---------------------------------------------------------------- holders

def mint_info(url: str, headers: dict, mint: str) -> dict:
    acc = rpc(url, headers, "getAccountInfo", [mint, {"encoding": "base64", "dataSlice": {"offset": 0, "length": 0}}])
    value = acc and acc.get("value")
    if not value:
        raise RpcError(f"{mint} does not exist on this cluster")
    if value["owner"] not in (TOKEN_PROGRAM, TOKEN_2022):
        raise RpcError(f"{mint} is not a token mint (owner {value['owner']})")
    supply = rpc(url, headers, "getTokenSupply", [mint])["value"]
    return {"mint": mint, "program": value["owner"], "decimals": supply["decimals"], "supply": int(supply["amount"])}


def holder_filters(program: str, mint: str) -> list[dict]:
    f = [{"memcmp": {"offset": 0, "bytes": mint}}]
    # Token program accounts are always 165 bytes. Token-2022 accounts vary with extensions, so no size filter.
    return ([{"dataSize": ACCOUNT_SIZE}] + f) if program == TOKEN_PROGRAM else f


def parse_slice(b64: str) -> tuple[str, int]:
    """dataSlice offset 32, length 40 = owner (32 bytes) + amount (u64 little-endian)."""
    raw = base64.b64decode(b64)
    return b58encode(raw[:32]), int.from_bytes(raw[32:40], "little")


def fetch_accounts(url: str, headers: dict, program: str, mint: str) -> list[tuple[str, str, int]]:
    """All token accounts of the mint as (token_account, owner, amount)."""
    res = rpc(url, headers, "getProgramAccounts", [program, {
        "encoding": "base64", "commitment": "confirmed",
        "dataSlice": {"offset": 32, "length": 40},
        "filters": holder_filters(program, mint)}])
    out = []
    for item in res:
        owner, amount = parse_slice(item["account"]["data"][0])
        out.append((item["pubkey"], owner, amount))
    return out


def aggregate(accounts: list[tuple[str, str, int]], include_zero: bool = False) -> list[dict]:
    """One row per owner wallet (an owner can hold several token accounts of the same mint), largest first."""
    by_owner: dict[str, dict] = {}
    for acct, owner, amount in accounts:
        h = by_owner.setdefault(owner, {"owner": owner, "amount": 0, "accounts": []})
        h["amount"] += amount
        h["accounts"].append(acct)
    rows = [h for h in by_owner.values() if include_zero or h["amount"] > 0]
    rows.sort(key=lambda h: (-h["amount"], h["owner"]))
    return rows


def ui(amount: int, decimals: int) -> str:
    """Human amount: grouped integer part, at most 4 decimals (rounded half up), trailing zeros dropped."""
    keep = min(decimals, 4)
    scale = 10 ** (decimals - keep)
    q = (amount + scale // 2) // scale
    whole, frac = divmod(q, 10 ** keep)
    frac_s = str(frac).rjust(keep, "0").rstrip("0") if keep else ""
    return f"{whole:,}" + (f".{frac_s}" if frac_s else "")


def to_decimal(amount: int, decimals: int) -> str:
    """Exact decimal string of a raw amount, no trailing zeros."""
    if decimals == 0:
        return str(amount)
    s = str(amount).rjust(decimals + 1, "0")
    frac = s[-decimals:].rstrip("0")
    return s[:-decimals] + (f".{frac}" if frac else "")


def share_pct6(amount: int, supply: int) -> str:
    """Share of supply in percent with exactly 6 decimals, rounded half up, using integers only."""
    if not supply:
        return "0.000000"
    q = (amount * 100 * 10**6 * 2 + supply) // (2 * supply)
    return f"{q // 10**6}.{q % 10**6:06d}"


def share(amount: int, supply: int) -> float:
    return amount * 100 / supply if supply else 0.0


def concentration(rows: list[dict], supply: int) -> dict:
    total = sum(r["amount"] for r in rows)
    out = {}
    for n in (1, 10, 50, 100):
        top = sum(r["amount"] for r in rows[:n])
        out[f"top{n}_pct"] = round(share(top, supply), 2)
    out["held_pct"] = round(share(total, supply), 2)
    return out


def largest(url: str, headers: dict, mint: str, decimals: int) -> list[dict]:
    """Quick mode: the 20 largest token accounts and their owners. Works on any size of token."""
    top = rpc(url, headers, "getTokenLargestAccounts", [mint])["value"]
    if not top:
        return []
    infos = rpc(url, headers, "getMultipleAccounts", [[t["address"] for t in top], {"encoding": "jsonParsed"}])["value"]
    rows: dict[str, dict] = {}
    for t, info in zip(top, infos):
        owner = (info or {}).get("data", {}).get("parsed", {}).get("info", {}).get("owner", "?")
        h = rows.setdefault(owner, {"owner": owner, "amount": 0, "accounts": []})
        h["amount"] += int(t["amount"])
        h["accounts"].append(t["address"])
    return sorted(rows.values(), key=lambda h: -h["amount"])


# ---------------------------------------------------------------- output

def write_csv(path: str, rows: list[dict], info: dict) -> None:
    with open(path, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["rank", "owner", "amount_raw", "amount", "share_pct", "token_accounts"])
        for i, r in enumerate(rows, 1):
            w.writerow([i, r["owner"], r["amount"], to_decimal(r["amount"], info["decimals"]),
                        share_pct6(r["amount"], info["supply"]), len(r["accounts"])])


def report(info: dict, rows: list[dict], n_accounts: int | None, top: int, quick: bool) -> str:
    d, s = info["decimals"], info["supply"]
    prog = "Token-2022" if info["program"] == TOKEN_2022 else "SPL Token"
    lines = [f"Mint      {info['mint']} ({prog}, {d} decimals)",
             f"Supply    {ui(s, d)}"]
    if quick:
        lines.append("Mode      --largest: the 20 largest token accounts only, not every holder")
    else:
        c = concentration(rows, s)
        lines += [f"Holders   {len(rows):,} wallets with a balance ({n_accounts:,} token accounts)",
                  f"Top 1     {c['top1_pct']}% of supply",
                  f"Top 10    {c['top10_pct']}%    Top 50 {c['top50_pct']}%    Top 100 {c['top100_pct']}%"]
    lines += ["", f"{'#':>4}  {'Owner':<44}  {'Amount':>22}  {'% supply':>9}"]
    for i, r in enumerate(rows[:top], 1):
        extra = f"  ({len(r['accounts'])} accounts)" if len(r["accounts"]) > 1 else ""
        lines.append(f"{i:>4}  {r['owner']:<44}  {ui(r['amount'], d):>22}  {share(r['amount'], s):>8.3f}%{extra}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("mint", help="token mint address")
    p.add_argument("--top", type=int, default=20, help="rows to print (default 20)")
    p.add_argument("--csv", metavar="FILE", help="write every holder to a CSV file")
    p.add_argument("--json", action="store_true", help="print JSON instead of a table")
    p.add_argument("--largest", action="store_true", help="quick mode: top 20 accounts via getTokenLargestAccounts")
    p.add_argument("--include-zero", action="store_true", help="keep wallets with an empty token account")
    p.add_argument("--rpc", help="RPC URL (default: NLN_RPC_URL with NLN_API_KEY, else the public endpoint)")
    a = p.parse_args(argv)

    if not is_pubkey(a.mint):
        print(f"error: {a.mint} is not a valid Solana address", file=sys.stderr)
        return 2
    url, headers = endpoint(a.rpc)
    if url == PUBLIC_RPC:
        print("note: no NLN_API_KEY set, using the public endpoint (rate-limited; fine for small tokens)\n",
              file=sys.stderr)
    try:
        info = mint_info(url, headers, a.mint)
        if a.largest:
            rows, n_accounts = largest(url, headers, a.mint, info["decimals"]), None
        else:
            t0 = time.time()
            accounts = fetch_accounts(url, headers, info["program"], a.mint)
            n_accounts = len(accounts)
            rows = aggregate(accounts, a.include_zero)
            print(f"fetched {n_accounts:,} token accounts in {time.time() - t0:.1f}s\n", file=sys.stderr)
    except RpcError as e:
        print(f"error: {e}", file=sys.stderr)
        if "getProgramAccounts" in str(e):
            print("This endpoint does not serve getProgramAccounts for token programs. Use an RPC that does "
                  "(set NLN_API_KEY), or the public endpoint for small tokens.", file=sys.stderr)
        if "getTokenLargestAccounts" in str(e):
            print("Public endpoints refuse getTokenLargestAccounts. Set NLN_API_KEY, or drop --largest "
                  "to list every holder with getProgramAccounts.", file=sys.stderr)
        return 1

    if a.csv:
        write_csv(a.csv, rows, info)
        print(f"wrote {len(rows):,} rows to {a.csv}", file=sys.stderr)
    if a.json:
        out = {**info, "holders": len(rows), "token_accounts": n_accounts,
               **({} if a.largest else concentration(rows, info["supply"])),
               "top": [{"rank": i, "owner": r["owner"], "amount": str(r["amount"]),
                        "share_pct": round(share(r["amount"], info["supply"]), 6), "token_accounts": r["accounts"]}
                       for i, r in enumerate(rows[:a.top], 1)]}
        print(json.dumps(out, indent=2))
    else:
        print(report(info, rows, n_accounts, a.top, a.largest))
    return 0


if __name__ == "__main__":
    sys.exit(main())
