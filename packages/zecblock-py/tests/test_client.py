import io
import json
import unittest
import urllib.error
from decimal import Decimal
from unittest import mock

from zecblock import BASE_URLS, Client, ZecBlockError, zat_to_zec


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def respond(body):
    return FakeResponse(json.dumps(body).encode())


class ClientTest(unittest.TestCase):
    def test_urls(self):
        calls = []
        with mock.patch("urllib.request.urlopen", side_effect=lambda req, timeout: calls.append(req.full_url) or respond({"data": {}, "meta": {}})):
            zb = Client()
            zb.blocks(limit=5)
            zb.block(3000000)
            zb.pools()
            Client("testnet").mempool()
        self.assertEqual(calls, [
            f"{BASE_URLS['mainnet']}/blocks?limit=5",
            f"{BASE_URLS['mainnet']}/blocks/3000000",
            f"{BASE_URLS['mainnet']}/shielded-pools/overview",
            f"{BASE_URLS['testnet']}/mempool",
        ])

    def test_paginate(self):
        pages = [{"data": [1, 2], "meta": {"page": {"nextCursor": "abc"}}}, {"data": [3], "meta": {"page": {"nextCursor": None}}}]
        calls = []
        with mock.patch("urllib.request.urlopen", side_effect=lambda req, timeout: calls.append(req.full_url) or respond(pages.pop(0))):
            self.assertEqual(list(Client().paginate("/blocks", limit=2)), [1, 2, 3])
        self.assertTrue(calls[1].endswith("cursor=abc&limit=2") or calls[1].endswith("limit=2&cursor=abc"))

    def test_error(self):
        err = urllib.error.HTTPError("u", 429, "Too Many", {"Retry-After": "7"}, io.BytesIO(b'{"title": "Too many requests"}'))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            with self.assertRaises(ZecBlockError) as ctx:
                Client().mempool()
        self.assertEqual((ctx.exception.status, ctx.exception.retry_after), (429, 7))

    def test_zat_to_zec(self):
        self.assertEqual(zat_to_zec("300495000"), Decimal("3.00495"))


if __name__ == "__main__":
    unittest.main()
