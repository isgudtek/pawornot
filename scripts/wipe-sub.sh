#!/usr/bin/env bash
# Wipe every visible post from a test subreddit (all authors).
# Usage: scripts/wipe-sub.sh <subreddit>   e.g. scripts/wipe-sub.sh tabletop_gp_dev
set -euo pipefail

SUB="${1:?usage: scripts/wipe-sub.sh <subreddit>}"

python3 - "$SUB" <<'PY'
import base64, json, os, sys, time, urllib.parse, urllib.request, urllib.error

sub = sys.argv[1]
token_file = os.path.expanduser('~/.devvit/token')
raw = json.load(open(token_file))
token = json.loads(base64.b64decode(raw['token']).decode())['accessToken']
headers = {
    'Authorization': f'bearer {token}',
    'User-Agent': 'furryfrens-cleanup/0.1',
    'Content-Type': 'application/x-www-form-urlencoded',
}

def get_new():
    req = urllib.request.Request(
        f'https://oauth.reddit.com/r/{sub}/new?limit=100',
        headers={'Authorization': headers['Authorization'], 'User-Agent': headers['User-Agent']},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)['data']['children']

def post(path, params):
    req = urllib.request.Request(
        f'https://oauth.reddit.com{path}',
        data=urllib.parse.urlencode(params).encode(),
        headers=headers,
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code

total = 0
for rnd in range(1, 21):
    targets = [c['data'] for c in get_new() if not c['data'].get('removed_by_category')]
    if not targets:
        print(f'{sub}: feed clean after {rnd - 1} round(s)')
        break
    print(f'{sub} round {rnd}: {len(targets)} visible posts')
    for p in targets:
        pid = p['id']
        if p.get('stickied'):
            post('/api/set_subreddit_sticky', [('id', f't3_{pid}'), ('state', 'false')])
        st = post('/api/remove', [('id', f't3_{pid}'), ('spam', 'false')])
        total += 1
        print(f'  remove {pid} {st} u/{p.get("author")} | {str(p.get("title", ""))[:55]}')
        time.sleep(0.12)
else:
    print(f'{sub}: WARNING still had posts after 20 rounds')

remaining = [c['data'] for c in get_new() if not c['data'].get('removed_by_category')]
print(f'{sub}: removed {total}, visible remaining: {len(remaining)}')
PY
