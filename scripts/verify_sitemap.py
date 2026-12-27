"""Check mainnet sitemap HTML at build time or against the live public site."""

import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.error import HTTPError
from urllib.parse import urldefrag, urljoin, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
import xml.etree.ElementTree as ET

ORIGIN = "https://zecblock.com"
HOME = ORIGIN + "/"
MAPS = {ORIGIN + "/sitemap-" + slug + ".xml" for slug in ("core", "content", "tools")}
NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


class Page(HTMLParser):
    def __init__(self, url):
        super().__init__()
        self.url = url
        self.links = set()
        self.canonicals = []
        self.headings = []
        self.in_heading = False
        self.directives = []

    def handle_starttag(self, tag, attrs):
        attr = {key: value or "" for key, value in attrs}
        rel = attr.get("rel", "").lower().split()
        if tag == "a" and attr.get("href") and "nofollow" not in rel:
            self.links.add(urldefrag(urljoin(self.url, attr["href"])).url)
        elif tag == "link" and "canonical" in rel:
            self.canonicals.append(attr.get("href", ""))
        elif tag == "meta" and attr.get("name", "").lower() in ("robots", "googlebot"):
            self.directives.append(attr.get("content", ""))
        elif tag == "h1":
            self.in_heading = True
            self.headings.append("")

    def handle_data(self, data):
        if self.in_heading:
            self.headings[-1] += data

    def handle_endtag(self, tag):
        if tag == "h1":
            self.in_heading = False


def inspect(url, html, robots=""):
    page = Page(url)
    page.feed(html)
    page.close()
    errors = []
    if page.canonicals != [url] and not (url == HOME and page.canonicals == [ORIGIN]):
        errors.append(f"canonical {page.canonicals!r}")
    if re.search(r"\b(noindex|none)\b", " ".join([robots, *page.directives]), re.I):
        errors.append("noindex")
    if len(page.headings) != 1 or not page.headings[0].strip():
        errors.append("expected one non-empty H1")
    return page.links, [f"{url} — {error}" for error in errors]


def locations(xml, index=False):
    parent, child = ("sitemapindex", "sitemap") if index else ("urlset", "url")
    root = ET.fromstring(xml)
    if root.tag != NS + parent or not len(root):
        raise ValueError(f"expected non-empty {parent}")
    result = []
    for item in root:
        url = item.findtext(NS + "loc", "").strip()
        if item.tag != NS + child or not url.startswith(HOME) or "#" in url:
            raise ValueError(f"unexpected {child} or URL {url!r}")
        result.append(url)
    return result


def unreachable(graph):
    reached, pending = set(), [HOME]
    while pending:
        url = pending.pop()
        if url in reached:
            continue
        reached.add(url)
        pending.extend((graph.get(url, set()) & graph.keys()) - reached)
    return sorted(graph.keys() - reached)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url):
    # Stay below the public crawler rate limit. Never follow a redirect.
    time.sleep(3.5)
    request = Request(url, headers={"User-Agent": "ZecBlock-Sitemap-Check/1.0"})
    for attempt in range(3):
        try:
            with build_opener(NoRedirect).open(request, timeout=20) as response:
                if response.status != 200:
                    raise ValueError(f"HTTP {response.status}")
                return response.read().decode("utf-8"), ", ".join(response.headers.get_all("X-Robots-Tag", []))
        except HTTPError as error:
            error.close()
            if attempt == 2 or error.code not in (429, 502, 503, 504):
                raise
            time.sleep(15 * (attempt + 1))


def verify_live(get=fetch):
    children = locations(get(ORIGIN + "/sitemap.xml")[0], index=True)
    if not MAPS.issubset(children) or len(children) != len(set(children)):
        raise ValueError("missing or duplicate child sitemap")
    # Record-level and optional block shards are outside this bounded crawl.
    urls = [url for child in sorted(MAPS) for url in locations(get(child)[0])]
    if HOME not in urls:
        raise ValueError("missing homepage")
    errors = [f"{url} — duplicate" for url, count in Counter(urls).items() if count > 1]
    graph = {}
    for url in dict.fromkeys(urls):
        try:
            graph[url], issues = inspect(url, *get(url))
            errors.extend(issues)
        except (OSError, ValueError) as error:
            errors.append(f"{url} — {error}")
    errors.extend(f"{url} — no HTML path from home" for url in unreachable(graph))
    print(f"Checked {len(graph)} live URLs in {len(MAPS)} sitemaps")
    return errors


def verify_build():
    # A clean build has no HTML file for request-time routes. The production
    # check covers those and resolves the current grant ballot URLs.
    paths = json.loads(subprocess.check_output(["node", "-e", """
        const load = require('jiti').createJiti(require.resolve('./package.json'), { fsCache: false });
        const { STATIC_SITEMAP_SLUGS, getStaticSitemapEntries } = load('./lib/sitemaps.ts');
        const issues = load('./lib/newsletter/index.ts').getAllNewsletters();
        const research = load('./lib/research.ts').getAllResearch();
        console.log(JSON.stringify(STATIC_SITEMAP_SLUGS.flatMap(slug =>
          getStaticSitemapEntries(slug, '', issues, research).map(entry => entry.url))));
    """]))
    errors, checked = [], 0
    for path in paths:
        if urlsplit(path).query:
            continue
        stem = path.lstrip("/") or "index"
        file = Path(".next/server/app", stem + ".html")
        if not file.is_file():
            continue
        headers = json.loads(file.with_suffix(".meta").read_text()).get("headers", {})
        _, issues = inspect(ORIGIN + path, file.read_text(), headers.get("x-robots-tag", ""))
        errors.extend(issues)
        checked += 1
    if not checked:
        raise ValueError("no prerendered pages found, run the mainnet build first")
    print(f"Checked {checked} prerendered sitemap URLs")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="fetch public mainnet pages")
    args = parser.parse_args()
    failures = verify_live() if args.live else verify_build()
    if failures:
        raise SystemExit("\n".join(failures))
