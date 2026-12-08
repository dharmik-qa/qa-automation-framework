#!/usr/bin/env python3
"""Android driver over adb (emulator or real phone). Called by `npm run mobile -- android <cmd>`.

  tree [filter]                 visible nodes: class | text | desc | bounds
  tap "<text or desc>"          tap the first node whose text/desc equals it
  tapc "<substring>"            tap the first node whose text/desc contains it (case-insensitive)
  wait "<substring>" [sec]      wait until a node with that text shows (default 20 s)
  xy <x> <y>                    tap device pixels
  hold <x> <y> [ms]             long-press device pixels
  type "<text>"                 type into the focused field (never a password)
  swipe up|down|left|right
  launch <package[/activity]>   start an app
  stop <package>                force-stop an app
  url <https://…|deep link> [package]   open a link (optionally in that app)
  push <file>                   copy a file to /sdcard/Download (shows in the Files picker)
  back | home | enter
  shot <out.png>
  version <package>             installed versionName (versionCode)

Env (set by npm run mobile): ANDROID_SERIAL, QA_ADB.
Never type passwords with this tool."""
import os, re, subprocess, sys, time

ADB = os.environ.get("QA_ADB") or os.path.expanduser("~/Library/Android/sdk/platform-tools/adb")


def adb(*a, out=False, timeout=40):
    try:
        r = subprocess.run([ADB, *a], capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        subprocess.run([ADB, "shell", "pkill", "-f", "uiautomator"], capture_output=True)
        return b"" if out else 1
    if r.returncode and not out:
        sys.stderr.write(r.stderr.decode("utf-8", "replace"))
    return r.stdout if out else r.returncode


def unescape(s):
    return (s.replace("&#10;", " ").replace("&amp;", "&").replace("&quot;", '"').replace("&lt;", "<").replace("&gt;", ">").replace("&apos;", "'"))


def nodes():
    x = ""
    for _ in range(3):
        adb("shell", "rm", "-f", "/sdcard/window_dump.xml")
        adb("shell", "uiautomator", "dump", "/sdcard/window_dump.xml", timeout=15)
        x = adb("exec-out", "cat", "/sdcard/window_dump.xml", out=True).decode("utf-8", "replace")
        if "<node" in x:
            break
        time.sleep(1)
    res = []
    for n in re.findall(r"<node [^>]*>", x):
        g = lambda k: (re.search(fr' {k}="([^"]*)"', n) or [None, ""])[1]
        b = list(map(int, re.findall(r"-?\d+", g("bounds")))) or [0, 0, 0, 0]
        res.append((g("class").split(".")[-1], unescape(g("text")), unescape(g("content-desc")), b))
    return res


def tap_xy(x, y):
    adb("shell", "input", "tap", str(int(float(x))), str(int(float(y))))


def find(pred):
    for c, t, d, b in nodes():
        if pred(t) or pred(d):
            return c, t, d, b
    return None


def tap_match(pred, what):
    hit = find(pred)
    if not hit:
        sys.exit(f"NOT FOUND: {what}  (try: tree \"{what[:12]}\")")
    c, t, d, b = hit
    tap_xy((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
    print(f"tapped {c} '{(t or d)[:80]}' {b}")


def shell_quote_text(s):
    """`adb shell input text` needs spaces as %s and shell metacharacters escaped."""
    out = []
    for ch in s:
        if ch == " ":
            out.append("%s")
        elif ch in "\\'\"`$&|;<>()[]{}*?!#~":
            out.append("\\" + ch)
        else:
            out.append(ch)
    return "".join(out)


def screen_size():
    m = re.search(rb"(\d+)x(\d+)", adb("shell", "wm", "size", out=True))
    return (int(m.group(1)), int(m.group(2))) if m else (1080, 2400)


def main(a):
    cmd = a[0] if a else "help"
    if cmd == "tree":
        f = a[1].lower() if len(a) > 1 else None
        for c, t, d, b in nodes():
            if not (t or d) or (f and f not in (t + " " + d).lower()):
                continue
            print(f"{c} | {t[:100]!r} | {d[:60]!r} | {b}")
    elif cmd == "tap":
        tap_match(lambda s: s == a[1], a[1])
    elif cmd == "tapc":
        tap_match(lambda s: bool(s) and a[1].lower() in s.lower(), a[1])
    elif cmd == "wait":
        end = time.time() + float(a[2] if len(a) > 2 else 20)
        while time.time() < end:
            if find(lambda s: bool(s) and a[1].lower() in s.lower()):
                print("seen", a[1]); return
            time.sleep(1)
        sys.exit(f"NOT SEEN within timeout: {a[1]}")
    elif cmd == "xy":
        tap_xy(a[1], a[2]); print("tapped", a[1], a[2])
    elif cmd == "hold":
        x, y = str(int(float(a[1]))), str(int(float(a[2])))
        adb("shell", "input", "swipe", x, y, x, y, a[3] if len(a) > 3 else "1500"); print("held", x, y)
    elif cmd == "type":
        adb("shell", "input", "text", shell_quote_text(a[1])); print("typed")
    elif cmd == "swipe":
        W, H = screen_size()
        d = {"up": (W // 2, int(H * .75), W // 2, int(H * .3)), "down": (W // 2, int(H * .3), W // 2, int(H * .75)),
             "left": (int(W * .88), H // 2, int(W * .12), H // 2), "right": (int(W * .12), H // 2, int(W * .88), H // 2)}[a[1]]
        adb("shell", "input", "swipe", *map(str, d), "350"); print("swiped", a[1])
    elif cmd == "launch":
        comp = a[1]
        if "/" in comp:
            adb("shell", "am", "start", "-n", comp)
        else:
            adb("shell", "monkey", "-p", comp, "-c", "android.intent.category.LAUNCHER", "--pct-syskeys", "0", "1")
        print("started", comp)
    elif cmd == "stop":
        adb("shell", "am", "force-stop", a[1]); print("stopped", a[1])
    elif cmd == "url":
        args = ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", a[1]]
        if len(a) > 2:
            args.append(a[2].split("/")[0])
        adb(*args); print("opened", a[1])
    elif cmd == "push":
        name = os.path.basename(a[1])
        adb("push", a[1], f"/sdcard/Download/{name}")
        adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file:///sdcard/Download/{name}")
        print("pushed", f"/sdcard/Download/{name}")
    elif cmd == "back":
        adb("shell", "input", "keyevent", "KEYCODE_BACK"); print("back")
    elif cmd == "home":
        adb("shell", "input", "keyevent", "KEYCODE_HOME"); print("home")
    elif cmd == "enter":
        adb("shell", "input", "keyevent", "KEYCODE_ENTER"); print("enter")
    elif cmd == "shot":
        open(a[1], "wb").write(adb("exec-out", "screencap", "-p", out=True, timeout=30)); print(a[1])
    elif cmd == "version":
        d = adb("shell", "dumpsys", "package", a[1], out=True).decode("utf-8", "replace")
        vn = re.search(r"versionName=(\S+)", d); vc = re.search(r"versionCode=(\d+)", d)
        print(f"{vn.group(1)} ({vc.group(1)})" if vn else "NOT INSTALLED")
    else:
        print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
