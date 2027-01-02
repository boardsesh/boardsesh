"""Offline tests for Garmin publishing. No account, signing key or SDK required."""

import hashlib
import io
import json
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import store


class StoreTests(unittest.TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name)

    def test_version_is_one_safe_dashboard_label(self):
        self.assertEqual(store.version_label("1.0.10"), "1.0.10")
        for invalid in ["", "latest", "../1.2.3", "1.2", "01.2.3", "1.2.3\n", "1.2.3-rc1"]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                store.version_label(invalid)

    def test_version_fits_the_connect_iq_upload_form(self):
        maximum = "123456.123456.123456"
        self.assertEqual(store.version_label(maximum), maximum)
        with self.assertRaisesRegex(ValueError, "20 characters"):
            store.version_label(maximum + "7")

    def test_no_replacement_key_or_fallback(self):
        missing = self.root / "key"
        with self.assertRaisesRegex(ValueError, "PKCS#8"):
            store.release_key(missing)
        missing.write_bytes(b"unrelated")
        with self.assertRaisesRegex(ValueError, "Wrong Garmin signing key"):
            store.release_key(missing)

    def test_wrong_valid_signer_is_rejected_even_from_stdin(self):
        with patch.object(store.sys, "stdin") as stdin, patch.object(store.subprocess, "run") as openssl:
            stdin.isatty.return_value = False
            stdin.buffer = io.BytesIO(b"test-key")
            openssl.return_value.returncode = 0
            openssl.return_value.stdout = b"another-public-key"
            with self.assertRaisesRegex(ValueError, "Wrong Garmin signing key"):
                store.release_key(Path("-"))

    def test_signer_identity_uses_the_public_key(self):
        key = self.root / "test.der"
        key.write_bytes(b"test-key")
        fingerprint = hashlib.sha256(b"public-key").hexdigest()
        with patch.object(store, "STORE_PUBLIC_KEY_SHA256", fingerprint), patch.object(store.subprocess, "run") as openssl:
            openssl.return_value.returncode = 0
            openssl.return_value.stdout = b"public-key"
            self.assertEqual(store.release_key(key), b"test-key")
            self.assertEqual(openssl.call_args.kwargs["input"], b"test-key")

    def test_outstanding_changes_block_signing(self):
        with patch.object(store, "read", return_value=b" M source/example.mc"):
            with self.assertRaisesRegex(ValueError, "outstanding"):
                store.release_source()

    def test_archive_contains_the_watch_project_at_root(self):
        archive = io.BytesIO(store.source_archive("HEAD"))
        with tarfile.open(fileobj=archive) as files:
            paths = set(files.getnames())
        self.assertTrue({"manifest.xml", "monkey.jungle", "source/BoardseshApp.mc"} <= paths)
        self.assertFalse(any(path.startswith(("bin/", "packages/", "developer_key")) for path in paths))

    def test_sources_have_real_watch_tests_and_branded_icon(self):
        self.assertGreaterEqual(len(store.test_names(store.APP)), 115)
        icon = store.APP / "resources/drawables/launcher_icon.png"
        self.assertEqual(icon.read_bytes(), (store.APP.parent / "packages/web/public/icons/icon-192.png").read_bytes())

    def test_all_target_models_require_matching_device_profiles(self):
        (self.root / "manifest.xml").write_text(f"""
            <manifest xmlns="{store.IQ[1:-1]}">
              <application id="{store.APP_ID}">
                <products><product id="testwatch"/></products>
                <languages><language>eng</language></languages>
              </application>
            </manifest>""")
        device = self.root / "testwatch"
        device.mkdir()
        with self.assertRaises(FileNotFoundError):
            store.expected_products(self.root, self.root)
        profile = device / "compiler.json"
        parts = [{"number": "excluded", "languages": [{"code": "jpn"}]}]
        profile.write_text(json.dumps({"partNumbers": parts}))
        with self.assertRaisesRegex(ValueError, "No compatible"):
            store.expected_products(self.root, self.root)
        parts.append({"number": "included", "languages": [{"code": "eng"}]})
        profile.write_text(json.dumps({"partNumbers": parts}))
        self.assertEqual(store.expected_products(self.root, self.root), {"testwatch": ["included"]})

    def test_simulator_needs_all_named_passes_and_final_summary(self):
        names = ["testAuth", "testQueue"]
        complete = "RESULTS\nTest:    Status:\ntestQueue  PASS\ntestAuth  PASS\nRan 2 tests\n\nPASSED (passed=2, failed=0, errors=0)\n"
        for status in (0, 1):
            store.check_report(complete, names, status)
        for report in [
            complete.replace("testQueue", "testAuth"),
            complete.replace("testQueue  PASS", ""),
            complete.replace("testAuth  PASS", "testAuth  FAIL"),
            complete.replace("Ran 2", "testAuth FAIL\nRan 2"),
            "testAuth PASS\n" + complete.replace("testAuth  PASS", "testAuth  FAIL"),
            complete.replace("errors=0", "errors=1"),
            complete.split("Ran")[0],
            "FAILED\n" + complete,
            complete + complete,
        ]:
            with self.subTest(report=report), self.assertRaises(ValueError):
                store.check_report(report, names, 0)
        with self.assertRaises(ValueError):
            store.check_report(complete, names, 137)


class PackageTests(unittest.TestCase):
    def verify(self, *, parts=("part",), identity=store.APP_ID, program=store.PRODUCTION,
               signer=b"public", signature="test", fit=b"fields"):
        payloads = {
            "manifest.sig2": b"signature",
            "dev_key.pub": signer,
            "part/boardsesh.prg": program,
            "part/fit.json": fit,
        }
        nodes = "".join(
            f'<product partNumber="{part}" filename="{part}/boardsesh.prg" '
            f'sig2="{signature}" fitContributions="{part}/fit.json"/>'
            for part in parts
        )
        payloads["manifest.xml"] = (
            f'<manifest xmlns="{store.IQ[1:-1]}"><application id="{identity}">'
            f'<products>{nodes}</products></application></manifest>'
        ).encode()

        def source(*command):
            if command[0] == "openssl":
                return b"public"
            return payloads[command[-1]]

        with patch.object(store, "read", side_effect=source):
            store.verify_package(Path("boardsesh.iq"), {"fenix7": ["part"]}, "key")

    def test_complete_signed_variant(self):
        self.verify()

    def test_reject_incomplete_or_unexpected_packages(self):
        for changes in [
            {"parts": ()},
            {"parts": ("part", "part")},
            {"parts": ("another",)},
            {"identity": "other"},
            {"signer": b"other"},
            {"signature": ""},
            {"fit": b""},
            {"program": b"staging"},
            {"program": store.PRODUCTION + b" https://your-staging-host.example"},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.verify(**changes)


if __name__ == "__main__":
    unittest.main()
