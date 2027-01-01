"""Run device collectors and verify one complete matrix in a private CI workspace."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import contribute
import proof
import gate as verifier


REQUIRED_TARGETS = frozenset("""
ios-phone ios-tablet mac-catalyst html-chrome html-firefox html-webkit vite-chrome vite-firefox
vite-webkit next-app-chrome next-app-firefox next-app-webkit next-pages-chrome next-pages-firefox
next-pages-webkit html-ios-safari html-android-chrome vite-ios-safari vite-android-chrome
next-app-ios-safari next-app-android-chrome next-pages-ios-safari next-pages-android-chrome
android-webview android-phone android-tablet unity-editor unity-mono unity-webgl unreal-pie unreal-game
unreal-client
""".split())
REQUIRED_CASES = frozenset("""
control.mark control.capture control.record control.zone-whole control.zone-cancel control.draw
control.erase control.chat control.queue control.voice control.voice-stop control.voice-send control.send
control.discard control.close-card control.tab-all control.tab-to-send control.tab-working
control.send-now control.view-reply control.reply control.close-reply control.view-attachment
control.close-attachment control.back-reply control.previous-reply control.next-reply control.talk-send
control.talk-voice control.talk-voice-stop control.talk-voice-send control.talk-capture
control.talk-record control.talk-draw control.talk-option control.talk-answer control.retry control.edit
control.cancel control.resolve-follow-up control.upgrade control.close-queue control.cloud-pair
control.pairing-code control.pairing-number control.pairing-matches control.pairing-differs
control.close-pairing control.copy-channel control.copy-device control.edit-device-alias
control.close-connections control.queue-connection control.inbox-notice control.offline-connections
control.queue-attachment control.discard-media control.conversation-discard-media
control.conversation-retry control.saved-drawing control.draft-attachment control.talk-voice-preview
control.talk-discard control.voice-time control.characters-remaining control.reply-position
control.recording-pill control.recording-error control.close-recording-error control.more
control.row-edit control.row-cancel control.resend control.send-help control.talk-send-help
control.answer-help control.connections control.ask-yes control.ask-no flow.cold-open
flow.explicit-refresh flow.pair-confirmation flow.pair-rejection flow.revoke-and-relink
flow.installation-isolation flow.sealed-round-trip flow.screen-context flow.capture-region
flow.discard-before-send flow.microphone-denied flow.voice-with-capture flow.recording-limit
flow.language-and-region flow.accessible-inbox flow.text-policy flow.session-renewal
flow.timed-suspension flow.manual-readmission flow.weekly-quota flow.quota-accounting
flow.lost-acknowledgement flow.uncertain-delivery flow.retry-with-files flow.pending-restart
flow.change-before-receipt flow.change-after-receipt flow.receipt-order flow.question-answers
flow.thread-drafts flow.reply-markup flow.expired-task flow.update-required flow.version-compatibility
flow.unknown-fields flow.connection-states flow.release-isolation flow.viewport-change flow.lifecycle
flow.hidden-reply-deadline flow.minimal-install flow.visual-mark flow.visual-connection flow.visual-inbox
flow.visual-reply flow.visual-capture flow.visual-theme flow.visual-toolbar-order
flow.visual-input-return flow.visual-capture-return flow.visual-capture-scope flow.visual-reverse-crop
flow.visual-gesture-ownership flow.visual-picker-interruption flow.visual-mark-anchor
flow.visual-composer-fit flow.visual-history-position flow.visual-answer-replay
flow.visual-preview-colour flow.visual-preview-lifetime flow.visual-inbox-compact
flow.visual-inbox-regular flow.visual-inbox-hidpi flow.visual-inbox-3x flow.visual-voice-signal
flow.visual-optional-narration flow.visual-transfer-limits flow.visual-follow-up-buttons
""".split())


CRITICAL = """
flow.pair-confirmation flow.sealed-round-trip flow.screen-context flow.voice-with-capture
flow.retry-with-files flow.question-answers flow.visual-inbox-compact flow.release-isolation
""".split()


def check_catalog(full):
    proof._check_plan(full)
    if not REQUIRED_TARGETS.issubset(full["targets"]) or not REQUIRED_CASES.issubset(full["cases"]):
        raise ValueError("Incomplete protected catalog")


def critical_plan(full):
    check_catalog(full)
    if len(full["targets"]) < 32 or not set(CRITICAL).issubset(full["cases"]):
        raise ValueError("Incomplete critical coverage")
    return dict(full, cases=[case for case in full["cases"] if case in CRITICAL])


def verify_pr(path, base):
    expected = critical_plan(verifier.plan(base, True))
    contribute.check(path, expected)
    paths, source = verifier.snapshot()
    verifier.require(source == expected["source"], "Candidate changed during PR review")
    for family in verifier.check_native_sources(paths, full=True):
        verifier.check_bindings(family)
    print(f"Verified critical PR coverage only for {len(expected['targets'])} targets")



def run(base, drivers, critical=False):
    gate = [sys.executable, "-I", "-B", str(TOOLS / "gate.py")]
    flags = ["--base", base, "--all"]
    plan = json.loads(subprocess.check_output([*gate, "plan", *flags]))
    check_catalog(plan)
    if critical:
        plan = critical_plan(plan)
    contribute.comparison_targets(plan)
    source = Path.cwd()
    drivers = drivers.resolve(strict=True)
    if drivers.is_relative_to(source) or (drivers / "references").is_symlink():
        raise ValueError("Keep collectors outside the candidate")
    missing = [target for target in plan["targets"]
               if not (drivers / target).is_file() or not os.access(drivers / target, os.X_OK)]
    if missing:
        raise ValueError("Missing runtime collectors: " + ", ".join(missing))

    with tempfile.TemporaryDirectory(prefix="wink-runtime-") as tmp:
        folder = Path(tmp).resolve()
        path = folder / "plan.json"
        with proof.private_directory(folder) as directory:
            path.write_text(json.dumps(plan), encoding="utf-8")
            inputs = {key: text for key, text, _ in proof.counter_inputs()}
            contribute.create(directory, {"inputs.json": inputs})
            review = contribute.draft(plan, inputs)
            review["reviewer"] = "CI " + os.environ.get("GITHUB_RUN_ID", "local")
            def collect_target(target):
                print(f"Collecting {target}", flush=True)
                subprocess.run([drivers / target, source, path, target], cwd=folder, check=True,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            # Only the trusted runner knows how many independent guests it can allocate.
            slots = drivers / "pr-parallelism"
            workers = 1
            if critical and slots.exists():
                if slots.is_symlink() or not slots.is_file():
                    raise ValueError("Invalid runner capacity file")
                workers = int(slots.read_text().strip())
                if not 1 <= workers <= 32:
                    raise ValueError("Invalid runner capacity")
            with ThreadPoolExecutor(max_workers=workers) as pool:
                list(pool.map(collect_target, plan["targets"]))
            for target in plan["targets"]:
                review["targets"][target] = contribute.read(directory, target + ".result.json")
            # A guest cannot supply its own baseline. Never overwrite a collector's file or link.
            with proof.private_directory(drivers / "references") as references:
                for target in plan["targets"]:
                    for case in plan["cases"]:
                        name = f"{target}__{case}.reference.rgba"
                        data = proof._read_file(references, name, 33554432 * 4)
                        with (folder / name).open("xb") as stream:
                            stream.write(data)
            contribute.compare_all(directory, plan, review, fill=True)
            contribute.collect(directory, plan, review, fill=True)
            contribute.create(directory, {"review.json": review})
        if critical:
            return verify_pr(path, base)
        subprocess.run([*gate, "verify", *flags, "--plan", path], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--drivers", required=True, type=Path)
    parser.add_argument("--critical-pr", action="store_true")
    args = parser.parse_args()
    try:
        run(args.base, args.drivers, args.critical_pr)
    except (ValueError, KeyError, TypeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Runtime collection failed: {error}")
