"""Synthetic Ratspeak DMGs for verify-macos-dmg.sh (macOS only)."""

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest

VERIFY = Path(__file__).with_name("verify-macos-dmg.sh")
FLOOR = "13.0"
APP, IDENTIFIER, EXECUTABLE = "Ratspeak.app", "org.ratspeak.desktop", "ratspeak"
AGENT = ("org.ratspeak.desktop.app", "org.ratspeak.desktop.app", "Contents/MacOS/ratspeak")


def run(*args):
    return subprocess.run(args, check=True, capture_output=True)


def with_core(stage, app, binaries):
    shutil.copytree(app, stage / "Ratspeak Core.app", symlinks=True)


def other_identifier(stage, app, binaries):
    plist = app / "Contents/Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info["CFBundleIdentifier"] = "org.ratspeak.desktop.other"
    plist.write_bytes(plistlib.dumps(info))


def other_login_job(stage, app, binaries):
    agent = app / "Contents/Library/LaunchAgents/org.ratspeak.desktop.app.plist"
    agent.write_bytes(plistlib.dumps({"Label": "org.ratspeak.desktop.other.app",
                                      "BundleProgram": "Contents/MacOS/ratspeak"}))


def without_layout(stage, app, binaries):
    (stage / ".DS_Store").unlink()


def without_link(stage, app, binaries):
    (stage / "Applications").unlink()


def without_volume_icon(stage, app, binaries):
    (stage / ".VolumeIcon.icns").unlink()


def old_floor(stage, app, binaries):
    plist = app / "Contents/Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info["LSMinimumSystemVersion"] = "10.13"
    plist.write_bytes(plistlib.dumps(info))


def newer_build(stage, app, binaries):
    shutil.copy(binaries["arm64-newer"], app / "Contents/MacOS" / EXECUTABLE)


def foreign_link(stage, app, binaries):
    shutil.copy(binaries["arm64-linked"], app / "Contents/MacOS" / EXECUTABLE)


SCENARIOS = {
    "stable": {},
    "x86_64": {"arch": "x86_64"},
    "with_core": {"mutate": with_core},
    "other_identifier": {"mutate": other_identifier},
    "other_login_job": {"mutate": other_login_job},
    "unhardened": {"hardened": False},
    "without_layout": {"mutate": without_layout},
    "without_link": {"mutate": without_link},
    "without_volume_icon": {"mutate": without_volume_icon},
    "old_floor": {"mutate": old_floor},
    "newer_build": {"mutate": newer_build},
    "foreign_link": {"mutate": foreign_link},
}


@unittest.skipUnless(sys.platform == "darwin", "hdiutil, codesign and lipo are macOS tools")
class VerifyMacosDmg(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        source = cls.root / "main.c"
        source.write_text("int main(void) { return 0; }\n")
        cls.binaries = {}
        for arch in ("arm64", "x86_64"):
            cls.binaries[arch] = cls.root / f"exe-{arch}"
            run("clang", "-arch", arch, f"-mmacosx-version-min={FLOOR}", "-o",
                str(cls.binaries[arch]), str(source))
        cls.binaries["arm64-newer"] = cls.root / "exe-arm64-newer"
        run("clang", "-arch", "arm64", "-mmacosx-version-min=14.0", "-o",
            str(cls.binaries["arm64-newer"]), str(source))
        # A library outside the system, as a Homebrew one would be.
        library = cls.root / "libforeign.dylib"
        (cls.root / "foreign.c").write_text("int foreign(void) { return 0; }\n")
        run("clang", "-arch", "arm64", f"-mmacosx-version-min={FLOOR}", "-dynamiclib",
            "-install_name", str(library), "-o", str(library), str(cls.root / "foreign.c"))
        cls.binaries["arm64-linked"] = cls.root / "exe-arm64-linked"
        run("clang", "-arch", "arm64", f"-mmacosx-version-min={FLOOR}", "-o",
            str(cls.binaries["arm64-linked"]), str(source), str(library))
        stages = {name: cls.stage(name, **options) for name, options in SCENARIOS.items()}
        # hdiutil takes seconds per image, mostly waiting, so build them together.
        with ThreadPoolExecutor(max_workers=8) as pool:
            images = {name: pool.submit(cls.dmg, name, stage) for name, stage in stages.items()}
            cls.images = {name: image.result() for name, image in images.items()}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    @classmethod
    def stage(cls, scenario, arch="arm64", mutate=None, hardened=True):
        stage = cls.root / "stages" / scenario
        app = stage / APP
        (app / "Contents/MacOS").mkdir(parents=True)
        with open(app / "Contents/Info.plist", "wb") as plist:
            plistlib.dump({"CFBundleIdentifier": IDENTIFIER, "CFBundleExecutable": EXECUTABLE,
                           "CFBundlePackageType": "APPL", "LSMinimumSystemVersion": FLOOR}, plist)
        shutil.copy(cls.binaries[arch], app / "Contents/MacOS" / EXECUTABLE)
        agents = app / "Contents/Library/LaunchAgents"
        agents.mkdir(parents=True)
        name, label, program = AGENT
        with open(agents / f"{name}.plist", "wb") as plist:
            plistlib.dump({"Label": label, "BundleProgram": program}, plist)
        os.symlink("/Applications", stage / "Applications")
        (stage / ".background").mkdir()
        (stage / ".background/dmg-background.tiff").write_bytes(b"MM\x00*")
        (stage / ".DS_Store").write_bytes(b"\x00\x00\x00\x01Bud1 backgroundImageAlias dmg-background.tiff\x00")
        (stage / ".VolumeIcon.icns").write_bytes(b"icns")
        if mutate:
            mutate(stage, app, cls.binaries)
        for bundle in sorted(stage.glob("*.app")):
            sign = ["codesign", "--force", "--sign", "-"]
            if hardened:
                sign += ["--options", "runtime"]
            run(*sign, str(bundle))
        return stage

    @classmethod
    def dmg(cls, scenario, stage):
        image = cls.root / "images" / f"{scenario}.dmg"
        image.parent.mkdir(exist_ok=True)
        run("hdiutil", "create", "-quiet", "-srcfolder", str(stage), "-volname", "Ratspeak",
            "-fs", "HFS+", "-format", "UDZO", "-ov", str(image))
        return image

    def verify(self, scenario, arch="arm64", *flags):
        return subprocess.run(["bash", str(VERIFY), *flags, str(self.images[scenario]), arch],
                              capture_output=True, text=True)

    def assert_passes(self, scenario, arch="arm64", *flags):
        result = self.verify(scenario, arch, *flags)
        self.assertEqual(result.returncode, 0, result.stderr)

    def assert_fails(self, scenario, message, arch="arm64", *flags):
        result = self.verify(scenario, arch, *flags)
        self.assertNotEqual(result.returncode, 0, f"the verifier accepted {scenario}")
        self.assertIn(message, result.stderr)

    def test_ratspeak_passes(self):
        self.assert_passes("stable")

    def test_each_architecture_is_checked(self):
        self.assert_passes("x86_64", "x86_64")
        self.assert_fails("stable", "expected x86_64, got arm64", "x86_64")

    def test_ratspeak_and_only_it(self):
        self.assert_fails("with_core", "Expected exactly Ratspeak.app")

    def test_the_bundle_and_login_job_keep_their_identifiers(self):
        self.assert_fails("other_identifier", "expected org.ratspeak.desktop")
        self.assert_fails("other_login_job", "expected org.ratspeak.desktop.app")

    def test_the_app_is_hardened(self):
        self.assert_fails("unhardened", "Ratspeak.app is not signed with the hardened runtime")

    def test_the_app_is_built_for_the_macos_floor(self):
        self.assert_fails("old_floor", "Ratspeak.app declares LSMinimumSystemVersion 10.13, expected 13.0")
        self.assert_fails("newer_build", "Ratspeak.app's executable targets macOS 14.0")

    def test_only_system_libraries_are_linked(self):
        self.assert_fails("foreign_link", "Ratspeak.app links outside the system")

    def test_a_developer_id_build_refuses_ad_hoc_signatures(self):
        self.assert_fails("stable", "Ratspeak.app is signed ad hoc", "arm64", "--developer-id")

    def test_layout_and_applications_link(self):
        self.assert_fails("without_layout", "Missing Finder .DS_Store layout metadata")
        self.assert_passes("without_layout", "arm64", "--no-layout")
        self.assert_fails("without_link", "Missing Applications link")
        self.assert_fails("without_volume_icon", "Missing volume icon")


if __name__ == "__main__":
    unittest.main()
