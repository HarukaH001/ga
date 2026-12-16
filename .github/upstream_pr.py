"""Open (once) a PR upstream -> main in ga-hangar; if Actions may not open PRs, open an issue instead."""
import json, os, sys, urllib.request, urllib.error

repo, token, count = os.environ["REPO"], os.environ["GH_TOKEN"], sys.argv[1]
owner = repo.split("/")[0]


def api(method, path, body=None):
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}{path}", method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


title = "Sync upstream oilxiii/ga into main"
body = (f"oilxiii/ga has {count} commit(s) that main does not have yet.\n\n"
        "Merge by hand: our version always wins on conflicts (our card rules, PA01, server, AI); "
        "take upstream's new features and assets. See .github/UPSTREAM.md.")
if api("GET", f"/pulls?state=open&head={owner}:upstream&base=main"):
    print("merge PR already open"); sys.exit(0)
try:
    pr = api("POST", "/pulls", {"title": title, "head": "upstream", "base": "main", "body": body})
    print("opened", pr["html_url"])
except urllib.error.HTTPError as e:
    print("PR refused:", e.code, e.read()[:200])
    if any(i["title"] == title for i in api("GET", "/issues?state=open")):
        print("issue already open"); sys.exit(0)
    print("opened issue", api("POST", "/issues", {"title": title, "body": body})["html_url"])
