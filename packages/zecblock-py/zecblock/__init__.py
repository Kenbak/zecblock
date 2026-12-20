"""ZecBlock Zcash API client. No API key needed for public reads.

Docs: https://zecblock.com/docs · OpenAPI: https://zecblock.com/openapi-v1.json
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal
from typing import Any, Iterator, Optional

__all__ = ["Client", "ZecBlockError", "BASE_URLS", "zat_to_zec"]
__version__ = "0.1.0"

BASE_URLS = {
    "mainnet": "https://api.zecblock.com/v1",
    "testnet": "https://api.testnet.zecblock.com/v1",
}


class ZecBlockError(Exception):
    """An HTTP error from the API, with its problem document and Retry-After (seconds)."""

    def __init__(self, status: int, problem: Any, retry_after: Optional[int] = None):
        detail = (problem or {}).get("detail") or (problem or {}).get("title") if isinstance(problem, dict) else None
        super().__init__(detail or f"HTTP {status}")
        self.status = status
        self.problem = problem
        self.retry_after = retry_after


class Client:
    """Thin client for https://api.zecblock.com/v1. Every method returns the {data, meta} envelope."""

    def __init__(self, network: str = "mainnet", base_url: Optional[str] = None, timeout: float = 30.0):
        if base_url is None and network not in BASE_URLS:
            raise ValueError(f"Unknown network: {network}")
        self.base_url = (base_url or BASE_URLS[network]).rstrip("/")
        self.timeout = timeout

    def get(self, path: str, **query: Any) -> dict:
        """GET any v1 path, e.g. client.get("/blocks", limit=5)."""
        params = {k: str(v) for k, v in query.items() if v is not None}
        url = self.base_url + ("" if path.startswith("/") else "/") + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": f"zecblock-python/{__version__}"})
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            try:
                problem = json.loads(error.read().decode("utf-8"))
            except ValueError:
                problem = None
            retry = error.headers.get("Retry-After")
            raise ZecBlockError(error.code, problem, int(retry) if retry and retry.isdigit() else None) from None

    @staticmethod
    def _id(value: Any) -> str:
        return urllib.parse.quote(str(value), safe="")

    def blocks(self, limit: Optional[int] = None, cursor: Optional[str] = None) -> dict:
        """Recent blocks, newest first. Page with meta["page"]["nextCursor"]."""
        return self.get("/blocks", limit=limit, cursor=cursor)

    def block(self, height_or_hash: Any) -> dict:
        """One block by height or hash."""
        return self.get(f"/blocks/{self._id(height_or_hash)}")

    def transactions(self, limit: Optional[int] = None, cursor: Optional[str] = None) -> dict:
        return self.get("/transactions", limit=limit, cursor=cursor)

    def transaction(self, txid: str) -> dict:
        """One transaction by its 64-character hash."""
        return self.get(f"/transactions/{self._id(txid)}")

    def address(self, address: str) -> dict:
        """Public activity of a transparent address (t1..., t3... or Bonsai tu1...)."""
        return self.get(f"/addresses/{self._id(address)}")

    def mempool(self) -> dict:
        return self.get("/mempool")

    def pools(self) -> dict:
        """Shielded pool balances (Sprout, Sapling, Orchard, Ironwood) and transparent supply, in zatoshis."""
        return self.get("/shielded-pools/overview")

    def paginate(self, path: str, **query: Any) -> Iterator[Any]:
        """Yield every item of a cursor-paginated list."""
        cursor = None
        while True:
            page = self.get(path, cursor=cursor, **query)
            yield from page["data"]
            cursor = ((page.get("meta") or {}).get("page") or {}).get("nextCursor")
            if not cursor:
                return


def zat_to_zec(zat: Any) -> Decimal:
    """Zatoshis (decimal string or int) to ZEC, exactly."""
    return Decimal(int(zat)) / Decimal(100_000_000)
