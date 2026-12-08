#!/usr/bin/env python3
"""iPhone driver over WebDriverAgent (WDA) on the USB tunnel. Called by `npm run mobile -- ios <cmd>`.

  status                        WDA up? which app is in front?
  launch <bundleId>             start/attach a session on that app (no quiescence wait: long pages don't hang)
  terminate <bundleId>          kill the app (clears stuck Safari notices: terminate, then launch)
  url <https://…>               open a URL in Safari
  tree [filter]                 visible elements: type | label | x,y wxh
  tap "<label>"                 tap the first element whose label/name equals the text
  tapc "<substring>"            tap the first element whose label contains the text (case-insensitive)
  scrollto "<label prefix>"     scroll a cell/button/text into view, then tap it
  xy <x> <y>                    tap at a point (points, not pixels)
  hold <x> <y> [ms]             long-press at a point
  type "<text>"                 type into the focused field (never a password)
  swipe up|down|left|right
  find "<text>"                 Safari: Find on Page (reaches rows deep in very long pages)
  alert accept|dismiss|text     system/web alert
  back | home
  shot <out.png>                screenshot via WDA
  source <out.json>             full element tree as JSON (for debugging selectors)

Env (set by npm run mobile): QA_IOS_UDID, QA_WDA_PORT, DEVELOPER_DIR, QA_MOBILE_STATE (state folder).
Never type passwords with this tool."""
import base64, json, os, re, subprocess, sys, time, urllib.error, urllib.request

UDID = os.environ.get("QA_IOS_UDID", "")
PORT = os.environ.get("QA_WDA_PORT", "8100")
STATE_DIR = os.environ.get("QA_MOBILE_STATE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".state")
os.makedirs(STATE_DIR, exist_ok=True)
SID_FILE = os.path.join(STATE_DIR, f"wda-session-{UDID or 'default'}")
HOST_FILE = os.path.join(STATE_DIR, f"wda-host-{UDID or 'default'}")
NO_WAIT = {"shouldWaitForQuiescence": False, "waitForIdleTimeout": 0, "animationCoolOffTimeout": 0}


def resolve_host():
    """The CoreDevice tunnel address changes between connects; ask devicectl for the current one."""
    out = subprocess.run(["xcrun", "devicectl", "device", "info", "details", "--device", UDID],
                         capture_output=True, text=True).stdout
    m = re.search(r"Tunnel IP Address:\s*(\S+)", out)
    if not m:
        sys.exit("iPhone tunnel not found: is the phone unlocked, trusted and on the cable? (npm run mobile -- doctor ios)")
    h = f"http://[{m.group(1)}]:{PORT}"
    open(HOST_FILE, "w").write(h)
    return h


def host():
    try:
        return open(HOST_FILE).read().strip()
    except OSError:
        return resolve_host()


def call(method, path, body=None, timeout=60, _retry=True):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(host() + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"WDA {method} {path}: HTTP {e.code} {e.read()[:300].decode('utf-8', 'replace')}")
    except Exception:
        if not _retry:
            raise SystemExit("WDA not reachable. Start it: npm run mobile -- up ios")
        resolve_host()
        return call(method, path, body, timeout, False)


def new_session(bundle=None):
    caps = dict(NO_WAIT)
    if bundle:
        caps["bundleId"] = bundle
    r = call("POST", "/session", {"capabilities": {"alwaysMatch": caps}}, timeout=120)
    s = r.get("sessionId") or r["value"]["sessionId"]
    open(SID_FILE, "w").write(s)
    try:
        call("POST", f"/session/{s}/appium/settings", {"settings": {"waitForIdleTimeout": 0, "animationCoolOffTimeout": 0}})
    except SystemExit:
        pass
    return s


def sid():
    try:
        s = open(SID_FILE).read().strip()
        call("GET", f"/session/{s}", timeout=15)
        return s
    except (OSError, SystemExit):
        return new_session()


def walk(node, out):
    lab = node.get("label") or node.get("name") or node.get("value")
    r = node.get("rect") or {}
    if node.get("isVisible", "1") in ("1", True, 1) and lab and r.get("width", 0) > 0:
        out.append((node.get("type", ""), str(lab), r))
    for c in node.get("children") or []:
        walk(c, out)
    return out


def elements():
    s = sid()
    return walk(call("GET", f"/session/{s}/source?format=json", timeout=120)["value"], [])


def tap_xy(x, y):
    call("POST", f"/session/{sid()}/wda/tap", {"x": float(x), "y": float(y)})


def hold_xy(x, y, ms=1200):
    """W3C pointer actions: the only long-press WDA honours on every iOS version."""
    s = sid()
    call("POST", f"/session/{s}/actions", {"actions": [{"type": "pointer", "id": "f1", "parameters": {"pointerType": "touch"},
         "actions": [{"type": "pointerMove", "duration": 0, "x": int(float(x)), "y": int(float(y))}, {"type": "pointerDown", "button": 0},
                     {"type": "pause", "duration": int(ms)}, {"type": "pointerUp", "button": 0}]}]})


def tap_match(pred, what):
    for t, lab, r in elements():
        if pred(lab):
            tap_xy(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)
            print(f"tapped {t.replace('XCUIElementType', '')} '{lab[:80]}' at {int(r['x'])},{int(r['y'])}")
            return
    sys.exit(f"NOT FOUND: {what}  (try: tree \"{what[:12]}\")")


def predicate(value):
    return call("POST", f"/session/{sid()}/elements", {"using": "predicate string", "value": value})["value"]


def q(s):
    return s.replace("\\", "\\\\").replace("'", "\\'")


def main(a):
    cmd = a[0] if a else "help"
    if cmd == "status":
        st = call("GET", "/status", timeout=10)
        ready = st.get("value", {}).get("ready")
        try:
            app = call("GET", f"/session/{sid()}/wda/activeAppInfo", timeout=15)["value"].get("bundleId")
        except SystemExit:
            app = "?"
        print(f"WDA ready={ready} host={host()} front={app}")
    elif cmd == "launch":
        print("session", new_session(a[1]))
    elif cmd == "terminate":
        call("POST", f"/session/{sid()}/wda/apps/terminate", {"bundleId": a[1]}); print("terminated", a[1])
    elif cmd == "url":
        new_session("com.apple.mobilesafari")
        call("POST", f"/session/{sid()}/url", {"url": a[1]}); print("opened", a[1])
    elif cmd == "tree":
        f = a[1].lower() if len(a) > 1 else None
        for t, lab, r in elements():
            if f and f not in lab.lower():
                continue
            print(f"{t.replace('XCUIElementType', '')} | {lab[:90]!r} | {int(r['x'])},{int(r['y'])} {int(r['width'])}x{int(r['height'])}")
    elif cmd == "tap":
        tap_match(lambda l: l == a[1], a[1])
    elif cmd == "tapc":
        tap_match(lambda l: a[1].lower() in l.lower(), a[1])
    elif cmd == "scrollto":
        types = " OR ".join(f"type == 'XCUIElementType{t}'" for t in ("Cell", "Button", "StaticText", "Link"))
        els = predicate(f"label BEGINSWITH '{q(a[1])}' AND ({types})")
        if not els:
            sys.exit(f"NOT FOUND: {a[1]}")
        e = els[0]["ELEMENT"]
        try:
            call("POST", f"/session/{sid()}/wda/element/{e}/scroll", {"toVisible": True})
        except SystemExit:
            pass
        call("POST", f"/session/{sid()}/element/{e}/click", {}); print("clicked", a[1])
    elif cmd == "xy":
        tap_xy(a[1], a[2]); print("tapped", a[1], a[2])
    elif cmd == "hold":
        hold_xy(a[1], a[2], a[3] if len(a) > 3 else 1200); print("held", a[1], a[2])
    elif cmd == "type":
        call("POST", f"/session/{sid()}/wda/keys", {"value": list(a[1])}); print("typed")
    elif cmd == "swipe":
        s = sid(); w = call("GET", f"/session/{s}/window/size")["value"]
        W, H = w["width"], w["height"]; cx, cy = W / 2, H / 2
        d = {"up": (cx, H * .75, cx, H * .25), "down": (cx, H * .3, cx, H * .8),
             "left": (W * .85, cy, W * .15, cy), "right": (W * .15, cy, W * .85, cy)}[a[1]]
        call("POST", f"/session/{s}/wda/dragfromtoforduration", {"fromX": d[0], "fromY": d[1], "toX": d[2], "toY": d[3], "duration": 0.3})
        print("swiped", a[1])
    elif cmd == "find":
        # Safari: Share sheet is unreliable; the address bar menu has "Find on Page". Tap the page-format
        # button, then Find on Page, then type. Falls back to telling the caller what it saw.
        for lab in ("Page Menu", "Page Settings", "Format Options"):
            if predicate(f"label == '{lab}'"):
                tap_match(lambda l, lab=lab: l == lab, lab); break
        time.sleep(1)
        tap_match(lambda l: l.lower().startswith("find on page"), "Find on Page"); time.sleep(1)
        call("POST", f"/session/{sid()}/wda/keys", {"value": list(a[1] + "\n")}); print("find", a[1])
    elif cmd == "alert":
        act = a[1] if len(a) > 1 else "text"
        if act == "text":
            print(call("GET", f"/session/{sid()}/alert/text").get("value"))
        else:
            call("POST", f"/session/{sid()}/alert/{act}", {}); print("alert", act)
    elif cmd == "back":
        tap_match(lambda l: l.lower() in ("back", "close", "done", "cancel"), "Back/Close/Done")
    elif cmd == "home":
        call("POST", "/wda/homescreen"); print("home")
    elif cmd == "shot":
        open(a[1], "wb").write(base64.b64decode(call("GET", "/screenshot", timeout=60)["value"])); print(a[1])
    elif cmd == "source":
        json.dump(call("GET", f"/session/{sid()}/source?format=json", timeout=120)["value"], open(a[1], "w"), indent=1); print(a[1])
    else:
        print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
