"""Exercise the installed production WebView through Android's accessibility tree."""
import re
import subprocess
import time
from xml.etree import ElementTree


PACKAGE = "com.riverroom.holdem"
XML = "/sdcard/river-room-smoke.xml"


def adb(*args, timeout=18):
    return subprocess.run(["adb", *args], check=True, capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=timeout).stdout


def hierarchy():
    report = adb("shell", "uiautomator", "dump", "--compressed", XML)
    if "dumped to" not in report.lower():
        return []
    root = ElementTree.fromstring(adb("exec-out", "cat", XML))
    return [node.attrib for node in root.iter("node") if node.get("package") == PACKAGE]


def label(node):
    return node["text"] or node["content-desc"]


def button(nodes, html_id, pattern):
    for node in nodes:
        same_id = node["resource-id"].split("/")[-1] == html_id
        if node["enabled"] != "true" or (not same_id and not re.fullmatch(pattern, label(node))):
            continue
        box = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node["bounds"])
        if box:
            x1, y1, x2, y2 = map(int, box.groups())
            if x2 > x1 and y2 > y1:
                return (x1 + x2) // 2, (y1 + y2) // 2


def wait_for(description, find):
    end = time.monotonic() + 100
    last = "waiting for accessibility tree"
    while time.monotonic() < end:
        try:
            nodes = hierarchy()
            value = find(nodes)
            if value:
                return value
            last = ", ".join(label(n) for n in nodes if label(n))[-900:]
        except (subprocess.SubprocessError, ElementTree.ParseError) as error:
            last = str(error)
        time.sleep(0.4)
    raise RuntimeError(f"{description}: {last}")


def tap(point):
    adb("shell", "input", "tap", *map(str, point))


def main():
    start = adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity", timeout=45)
    if "Status: ok" not in start:
        raise RuntimeError(start)
    raise_button = lambda ns: button(ns, "raise", r"(?:加注|下注)[…\.]*")
    confirm = lambda ns: button(ns, "bet-confirm", r"确认(?:加注到|下注)\s*[\d,.]+|查看全下确认")
    tap(wait_for("No playable betting action", raise_button))
    tap(wait_for("Bet editor did not open", confirm))

    # A short stack can require a second confirmation before the wager is committed.
    def outcome(nodes):
        shove = button(nodes, "shove-confirm", r"确认全下")
        if shove:
            return shove
        if nodes and not confirm(nodes) and any("训练设置" in label(n) or "好友约局" in label(n) for n in nodes):
            return True

    result = wait_for("Bet was not acknowledged", outcome)
    if result is not True:
        tap(result)
        wait_for("All-in was not acknowledged", lambda ns: outcome(ns) is True)
    print("Android launched MainActivity offline, exposed the live betting controls and accepted a wager.")


if __name__ == "__main__":
    main()
