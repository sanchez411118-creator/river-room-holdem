"""Exercise the installed production WebView through Android's accessibility tree."""
import argparse
import re
import subprocess
import time
from pathlib import Path
from xml.etree import ElementTree


PACKAGE = "com.riverroom.holdem"
XML = "/sdcard/river-room-smoke.xml"
CARD = r"(?:10|[2-9JQKA])[♠♥♦♣]"
HAND_ROW = re.compile(rf".+?\s*·\s*第\s*(\d+)\s*手\s+({CARD})\s+({CARD})\s+([+-][\d,]+)")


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


def launch():
    start = adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity", timeout=45)
    if "Status: ok" not in start:
        raise RuntimeError(start)


def open_journal():
    tap(wait_for("Review navigation was unavailable",
                 lambda ns: button(ns, "review-btn", r"(?:查看)?牌局复盘|复盘")))


def first_hand_row(nodes):
    for node in nodes:
        text = label(node)
        if HAND_ROW.fullmatch(text) and button([node], None, HAND_ROW):
            return text


def open_saved_hand(signature):
    match = HAND_ROW.fullmatch(signature)
    if not match:
        raise RuntimeError(f"Invalid hand signature: {signature!r}")
    numbered = rf"第\s*{match[1]}\s*手\s*·\s*底池\s*[\d,]+"
    holding = rf"我的手牌\s+{re.escape(match[2])}\s+{re.escape(match[3])}"
    open_journal()
    tap(wait_for("The exact saved hand was missing", lambda ns: button(ns, None, re.escape(signature))))
    def details(nodes):
        strings = [label(n) for n in nodes]
        return any(re.fullmatch(numbered, s) for s in strings) and any(re.fullmatch(holding, s) for s in strings)
    wait_for("Hand details did not show the original cards and hand number", details)
    tap(wait_for("Cannot close review", lambda ns: button(ns, "review-close", r"关闭复盘")))


def record_hand(path):
    tap(wait_for("Old release did not deal playable cards", lambda ns: button(ns, "fold", r"弃牌")))
    wait_for("Old release did not finish the hand",
             lambda ns: button(ns, "next", r"立即发下一手|再来一局") or any("主池 · " in label(n) for n in ns))
    open_journal()
    signature = wait_for("No completed training hand in the journal", first_hand_row)
    path.write_text(signature, encoding="utf-8")
    # Check disk persistence in the old version before testing package replacement.
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(2)
    adb("shell", "am", "force-stop", PACKAGE)
    launch()
    open_saved_hand(signature)
    print(f"Training hand survived a cold restart on 1.4.0: {signature}")


def wager():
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
    options = argparse.ArgumentParser()
    mode = options.add_mutually_exclusive_group()
    mode.add_argument("--record-hand", type=Path)
    mode.add_argument("--verify-hand", type=Path)
    args = options.parse_args()
    launch()
    if args.record_hand:
        record_hand(args.record_hand)
    else:
        if args.verify_hand:
            signature = args.verify_hand.read_text(encoding="utf-8")
            open_saved_hand(signature)
            print(f"Recovered the identical training hand and opened its details after updating: {signature}")
        wager()
