import unittest
from urllib.error import HTTPError

from verify_sitemap import HOME, NS, ORIGIN, inspect, locations, verify_live


def xml(tag, entries):
    child = "sitemap" if tag == "sitemapindex" else "url"
    rows = "".join(f"<{child}><loc>{url}</loc></{child}>" for url in entries)
    return f'<{tag} xmlns="{NS[1:-1]}">{rows}</{tag}>'


def page(url, href="/"):
    return f'<link rel="canonical" href="{url}"><h1>A <em>title</em></h1><a href="{href}">link</a>'


class SitemapTests(unittest.TestCase):
    def setUp(self):
        maps = [HOME + "sitemap-" + slug + ".xml" for slug in ("core", "content", "tools")]
        self.pages = {HOME + "sitemap.xml": xml("sitemapindex", maps)}
        for child, url in zip(maps, (HOME, HOME + "charts", HOME + "charts/supply")):
            self.pages[child] = xml("urlset", [url])
        self.pages.update({
            HOME: page(ORIGIN, "/charts#all"),
            HOME + "charts": page(HOME + "charts", "charts/supply"),
            HOME + "charts/supply": page(HOME + "charts/supply"),
        })

    def get(self, url):
        if url not in self.pages:
            error = HTTPError(url, 308, "redirect", {}, None)
            error.close()
            raise error
        return self.pages[url], ""

    def test_reachability_uses_real_html_links_to_exact_urls(self):
        self.assertEqual(verify_live(self.get), [])
        self.pages[HOME + "charts"] = page(HOME + "charts", "/charts/supply?range=30d")
        self.assertIn("no HTML path", verify_live(self.get)[0])
        self.pages[HOME] = page(ORIGIN, "/")
        self.assertEqual(len(verify_live(self.get)), 2)

    def test_duplicates_redirect_and_bad_markup_fail(self):
        self.pages[HOME + "sitemap-core.xml"] = xml("urlset", [HOME, HOME])
        del self.pages[HOME + "charts/supply"]
        errors = verify_live(self.get)
        self.assertTrue(any("duplicate" in error for error in errors))
        self.assertTrue(any("308" in error for error in errors))
        self.assertEqual(len(inspect(HOME, '<h1> </h1>', "googlebot: noindex")[1]), 3)
        self.assertEqual(len(inspect(HOME, page(ORIGIN) + '<meta name="robots" content="none"><h1>B</h1>')[1]), 2)

    def test_unknown_origins_and_empty_maps_fail_before_fetch(self):
        for entries in ([], ["https://zecblock.com.example/a"], [HOME + "#hash"]):
            with self.assertRaises(ValueError):
                locations(xml("urlset", entries))
