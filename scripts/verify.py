#!/usr/bin/env python3
"""Reverse It — one-command gate.

Run: python3 scripts/verify.py
Spawns the app on a throwaway port, then checks the audio maths, prompt packs,
every module parses, the PWA manifest + icons, the service worker shell, the
page's head tags, and every served endpoint. Prints ALL CHECKS PASSED on success.
"""
import json
import os
import socket
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8979
passed = 0
failed = []


def check(cond, label, detail=""):
    global passed
    if cond:
        passed += 1
        print(f"  ok  {label}")
    else:
        failed.append(f"{label}{(' — ' + detail) if detail else ''}")
        print(f"FAIL   {label}{(' — ' + detail) if detail else ''}")


def run(cmd, timeout=60):
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=timeout)


def png_dims(path):
    with open(path, "rb") as f:
        head = f.read(26)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", head[16:24])
    bit_depth, color_type = head[24], head[25]
    return w, h, bit_depth, color_type


def fetch(path, method="GET"):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


# 1. Node unit tests ---------------------------------------------------------
print("1. Audio + prompt unit tests")
for script in ("scripts/test-audio.mjs", "scripts/test-prompts.mjs"):
    r = run(["node", script])
    tail = (r.stdout or "").strip().splitlines()[-1:] if r.stdout else []
    check(r.returncode == 0, f"{script} passes", (r.stderr or r.stdout or "").strip()[-200:])
    if tail:
        print(f"       {tail[0]}")

# 2. Syntax of every JS module ----------------------------------------------
print("2. JS syntax")
for f in ("app.mjs", "audio.mjs", "audio-core.mjs", "prompts.mjs", "sw.js", "server.mjs"):
    r = run(["node", "--check", f])
    check(r.returncode == 0, f"node --check {f}", (r.stderr or "").strip()[:200])

# 3. HTML head + script wiring ----------------------------------------------
print("3. Page shell")
html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
for needle, label in [
    ('<link rel="manifest" href="/manifest.webmanifest">', "manifest link"),
    ('rel="apple-touch-icon"', "apple-touch-icon"),
    ('name="apple-mobile-web-app-capable" content="yes"', "ios standalone meta"),
    ('name="apple-mobile-web-app-title" content="Reverse It"', "ios title"),
    ('name="viewport"', "viewport meta"),
    ('name="theme-color"', "theme-color"),
    ("<title>Reverse It", "title"),
    ('type="module" src="/app.mjs"', "app module script"),
    ('id="player"', "shared audio element"),
]:
    check(needle in html, f"index.html has {label}")
check('id="player"' in html and "<audio" in html, "audio element present")
# no stray external resources (privacy + offline)
import re

ext = re.findall(r'(?:src|href)="(https?:)?//[^"]+"', html)
check(len(ext) == 0, "no external resources in index.html", str(ext[:3]))

# 4. Manifest + icons --------------------------------------------------------
print("4. PWA manifest + icons")
man = json.load(open(os.path.join(ROOT, "manifest.webmanifest"), encoding="utf-8"))
check(man.get("short_name") == "Reverse It", "manifest short_name")
check(man.get("display") == "standalone", "manifest display standalone")
check(man.get("start_url") == "/" and man.get("scope") == "/", "manifest start_url/scope")
check(bool(man.get("background_color")) and bool(man.get("theme_color")), "manifest colours")
icons = {i["src"]: i for i in man.get("icons", [])}
check("/icons/icon-192.png" in icons and icons["/icons/icon-192.png"]["sizes"] == "192x192", "manifest 192 icon")
check("/icons/icon-512.png" in icons and icons["/icons/icon-512.png"]["sizes"] == "512x512", "manifest 512 icon")
check(any(i.get("purpose") == "maskable" for i in man.get("icons", [])), "manifest maskable icon")

for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("icon-maskable-512.png", 512), ("apple-touch-icon-180.png", 180)):
    p = os.path.join(ROOT, "icons", name)
    dims = png_dims(p) if os.path.exists(p) else None
    check(dims is not None and dims[0] == size and dims[1] == size, f"{name} is {size}x{size} PNG", str(dims))
    if dims:
        if "apple-touch" in name or "maskable" in name:
            check(dims[3] == 2, f"{name} is opaque RGB (no transparency)", f"color_type={dims[3]}")
check(os.path.exists(os.path.join(ROOT, "icons", "favicon.svg")), "favicon.svg exists")

# 5. Service worker shell list ----------------------------------------------
print("5. Service worker")
sw = open(os.path.join(ROOT, "sw.js"), encoding="utf-8").read()
check("const VERSION" in sw, "sw has a cache version")
check("network-first" in sw or "fetch(req)" in sw, "sw is network-first")
shell = re.findall(r"'(/[^']*)'", sw.split("const SHELL = [", 1)[1].split("];", 1)[0])
check(len(shell) >= 12, f"sw SHELL lists {len(shell)} entries")
for path in shell:
    if path in ("/", "/index.html"):
        continue
    check(os.path.exists(os.path.join(ROOT, path.lstrip("/"))), f"sw shell file exists: {path}")

# 6. Live server checks (throwaway port) -------------------------------------
print("6. Served endpoints (localhost)")
sock = socket.socket()
sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
try:
    sock.bind(("0.0.0.0", PORT))
    sock.close()
except OSError:
    check(False, f"port {PORT} is free for the test server")
    print("\nFAILED", failed)
    sys.exit(1)

env = dict(os.environ, REVERSE_PORT=str(PORT))
proc = subprocess.Popen(
    ["node", "server.mjs"],
    cwd=ROOT,
    env=env,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)
try:
    ready = False
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/health", timeout=1) as r:
                if r.status == 200:
                    ready = True
                    break
        except Exception:
            time.sleep(0.15)
    check(ready, "server starts and answers /api/health")
    if ready:
        st, hd, body = fetch("/")
        check(st == 200 and b"Reverse It" in body, "GET / serves the app", f"status={st}")
        check("no-store" in hd.get("Cache-Control", ""), "shell served with no-store")
        check("text/html" in hd.get("Content-Type", ""), "index content-type html")

        for path, ctype in [
            ("/manifest.webmanifest", "application/manifest+json"),
            ("/sw.js", "text/javascript"),
            ("/app.mjs", "text/javascript"),
            ("/audio.mjs", "text/javascript"),
            ("/audio-core.mjs", "text/javascript"),
            ("/prompts.mjs", "text/javascript"),
            ("/style.css", "text/css"),
            ("/icons/icon-192.png", "image/png"),
            ("/icons/icon-512.png", "image/png"),
            ("/icons/icon-maskable-512.png", "image/png"),
            ("/icons/apple-touch-icon-180.png", "image/png"),
            ("/icons/favicon.svg", "image/svg+xml"),
        ]:
            st, hd, body = fetch(path)
            ok = st == 200 and ctype in hd.get("Content-Type", "") and len(body) > 0
            check(ok, f"GET {path} → 200 {ctype}", f"status={st} ct={hd.get('Content-Type')} len={len(body)}")

        st, hd, body = fetch("/manifest.webmanifest")
        try:
            json.loads(body)
            check(True, "served manifest is valid JSON")
        except Exception as e:
            check(False, "served manifest is valid JSON", str(e))

        st, hd, body = fetch("/api/health")
        check(st == 200 and json.loads(body).get("app") == "reverse-it", "/api/health returns app identity", body[:100].decode(errors="replace"))

        st, _, _ = fetch("/nope")
        check(st == 404, "unknown path 404s")
        st, _, _ = fetch("/%2e%2e/%2e%2e/%2e%2e/etc/passwd")
        check(st == 404, "dot-dot traversal is rejected", f"status={st}")
        st, _, _ = fetch("/..%2f..%2f..%2fetc%2fpasswd")
        check(st == 404, "encoded-slash traversal is rejected", f"status={st}")
        st, _, body = fetch("/", method="HEAD")
        check(st == 200 and body == b"", "HEAD / works")
        st, _, _ = fetch("/", method="POST")
        check(st == 405, "POST is rejected")

        # served JS equals disk copy (nothing stale)
        st, _, body = fetch("/app.mjs")
        check(body == open(os.path.join(ROOT, "app.mjs"), "rb").read(), "served app.mjs matches disk")
finally:
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except Exception:
        proc.kill()

# 7. Bundle references in app.mjs --------------------------------------------
print("7. App wiring")
app = open(os.path.join(ROOT, "app.mjs"), encoding="utf-8").read()
for act in (
    "go-solo", "go-setup", "solo-play-rev", "solo-to-mimic", "solo-play-flip",
    "solo-play-orig", "solo-mimic-again", "solo-restart", "round-ready-rec",
    "round-use-rec", "round-ready-gue", "round-play-rev", "round-to-mimic",
    "round-play-flip", "round-to-reveal", "round-yes", "round-no",
    "setup-add", "setup-remove", "setup-rounds", "setup-start",
    "results-again", "install-prompt", "nudge-dismiss",
):
    check(f"'{act}':" in app, f"action wired: {act}")
# every data-act in the HTML has a handler or is a static nav
acts_in_html = set(re.findall(r'data-act="([^"]+)"', html))
for a in sorted(acts_in_html):
    if a in ("go-howto", "menu-close", "mic-modal-close"):
        continue
    check(f"'{a}':" in app or f"'{a}'" in app, f"data-act in HTML handled: {a}")

print()
if failed:
    print(f"FAILED — {passed} passed, {len(failed)} failed")
    for f in failed:
        print("  - " + f)
    sys.exit(1)
print(f"ALL CHECKS PASSED — {passed} passed, 0 failed")
