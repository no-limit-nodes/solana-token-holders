"""Offline tests: python3 -m unittest discover -s python"""
import base64
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

import holders as h

MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
A = h.b58encode(bytes([1] * 32))
B = h.b58encode(bytes([2] * 32))


def slice_b64(owner: str, amount: int) -> str:
    return base64.b64encode(h.b58decode(owner) + amount.to_bytes(8, "little")).decode()


class Mock(BaseHTTPRequestHandler):
    """Answers like a mainnet RPC for one SPL mint with three token accounts (two owned by A)."""

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        m, p = req["method"], req["params"]
        if m == "getAccountInfo":
            owner = h.TOKEN_PROGRAM if p[0] == MINT else "11111111111111111111111111111111"
            result = {"value": {"owner": owner, "data": ["", "base64"]}}
        elif m == "getTokenSupply":
            result = {"value": {"amount": "1000000000", "decimals": 6}}
        elif m == "getProgramAccounts":
            Mock.last_filters = p[1]["filters"]
            result = [{"pubkey": "acct1", "account": {"data": [slice_b64(A, 300_000_000), "base64"]}},
                      {"pubkey": "acct2", "account": {"data": [slice_b64(B, 500_000_000), "base64"]}},
                      {"pubkey": "acct3", "account": {"data": [slice_b64(A, 0), "base64"]}},
                      {"pubkey": "acct4", "account": {"data": [slice_b64(A, 100_000_000), "base64"]}}]
        elif m == "getTokenLargestAccounts":
            result = {"value": [{"address": "acct2", "amount": "500000000"}, {"address": "acct1", "amount": "300000000"}]}
        elif m == "getMultipleAccounts":
            owners = {"acct1": A, "acct2": B}
            result = {"value": [{"data": {"parsed": {"info": {"owner": owners[x]}}}} for x in p[0]]}
        else:
            result = None
        data = json.dumps({"jsonrpc": "2.0", "id": 1, "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), Mock)
        cls.url = f"http://127.0.0.1:{cls.srv.server_port}/"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_base58(self):
        self.assertEqual(h.b58encode(bytes(32)), "1" * 32)
        self.assertEqual(h.b58encode(h.b58decode(MINT)), MINT)
        self.assertEqual(h.b58encode(h.b58decode(h.TOKEN_2022)), h.TOKEN_2022)
        self.assertTrue(h.is_pubkey(MINT))
        self.assertFalse(h.is_pubkey("notamint"))
        self.assertFalse(h.is_pubkey(MINT + "x"))
        self.assertFalse(h.is_pubkey("0OIl" * 8))

    def test_parse_slice(self):
        self.assertEqual(h.parse_slice(slice_b64(A, 2**64 - 1)), (A, 2**64 - 1))

    def test_filters(self):
        self.assertEqual(h.holder_filters(h.TOKEN_PROGRAM, MINT),
                         [{"dataSize": 165}, {"memcmp": {"offset": 0, "bytes": MINT}}])
        self.assertEqual(h.holder_filters(h.TOKEN_2022, MINT), [{"memcmp": {"offset": 0, "bytes": MINT}}])

    def test_aggregate_merges_owners_drops_zero_and_sorts(self):
        rows = h.aggregate([("a1", A, 5), ("b1", B, 7), ("a2", A, 3), ("c1", "C", 0)])
        self.assertEqual([(r["owner"], r["amount"], r["accounts"]) for r in rows], [(A, 8, ["a1", "a2"]), (B, 7, ["b1"])])
        self.assertEqual(len(h.aggregate([("c1", "C", 0)], include_zero=True)), 1)

    def test_amount_formatting(self):
        self.assertEqual(h.ui(700000086782832607, 9), "700,000,086.7828")
        self.assertEqual(h.ui(289780000000003500, 9), "289,780,000")
        self.assertEqual(h.ui(15, 0), "15")
        self.assertEqual(h.ui(123456789, 6), "123.4568")
        self.assertEqual(h.to_decimal(289780000000003500, 9), "289780000.0000035")
        self.assertEqual(h.to_decimal(5, 9), "0.000000005")
        self.assertEqual(h.to_decimal(1000, 0), "1000")

    def test_share(self):
        self.assertEqual(h.share_pct6(1, 3), "33.333333")
        self.assertEqual(h.share_pct6(2, 3), "66.666667")
        self.assertEqual(h.share_pct6(5, 0), "0.000000")
        c = h.concentration([{"amount": 50}, {"amount": 30}, {"amount": 20}], 200)
        self.assertEqual((c["top1_pct"], c["top10_pct"], c["held_pct"]), (25.0, 50.0, 50.0))

    def test_endpoint_choice(self):
        self.assertEqual(h.endpoint(None, {}), (h.PUBLIC_RPC, {}))
        self.assertEqual(h.endpoint(None, {"NLN_API_KEY": "k"}), (h.NLN_RPC, {"x-api-key": "k"}))
        self.assertEqual(h.endpoint(None, {"NLN_API_KEY": "k", "NLN_RPC_URL": "https://x"}), ("https://x", {"x-api-key": "k"}))
        self.assertEqual(h.endpoint("https://mine", {"NLN_API_KEY": "k"}), ("https://mine", {}))

    def test_full_flow_against_mock(self):
        info = h.mint_info(self.url, {}, MINT)
        self.assertEqual(info, {"mint": MINT, "program": h.TOKEN_PROGRAM, "decimals": 6, "supply": 1_000_000_000})
        accounts = h.fetch_accounts(self.url, {}, info["program"], MINT)
        self.assertEqual(Mock.last_filters[0], {"dataSize": 165})
        rows = h.aggregate(accounts)
        self.assertEqual([(r["owner"], r["amount"]) for r in rows], [(B, 500_000_000), (A, 400_000_000)])
        text = h.report(info, rows, len(accounts), 20, False)
        self.assertIn("Holders   2 wallets with a balance (4 token accounts)", text)
        self.assertIn("(3 accounts)", text)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "h.csv")
            h.write_csv(path, rows, info)
            with open(path) as f:
                self.assertEqual(f.read().splitlines()[1], f"1,{B},500000000,500,50.000000,1")

    def test_largest_against_mock(self):
        rows = h.largest(self.url, {}, MINT, 6)
        self.assertEqual([(r["owner"], r["amount"]) for r in rows], [(B, 500_000_000), (A, 300_000_000)])

    def test_not_a_mint(self):
        with self.assertRaises(h.RpcError):
            h.mint_info(self.url, {}, "11111111111111111111111111111111")

    def test_cli_rejects_bad_address(self):
        self.assertEqual(h.main(["notamint"]), 2)


if __name__ == "__main__":
    unittest.main()
