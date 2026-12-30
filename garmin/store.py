"""Build and check a Connect IQ Store candidate. See STORE.md for release steps."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from xml.etree import ElementTree

APP = Path(__file__).resolve().parent
APP_ID = "791967af89f846d6bad608f915bd3ae9"
# First Connect IQ Store signer. The earlier sideload on the test watch has
# a different key. Never replace this pin to make a build pass.
STORE_PUBLIC_KEY_SHA256 = "c025241391a37f059a21da32121c2ebae44ce7212a40504f508e9430463867a7"
SDK = "9.2.0"
IQ = "{http://www.garmin.com/xml/connectiq}"
PRODUCTION = b"https://ws.boardsesh.com"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(*command):
    return subprocess.check_output(command, cwd=APP, timeout=60)


def version_label(version):
    require(len(version) <= 20, "Garmin limits app versions to 20 characters")
    require(re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", version, re.ASCII),
            "Enter the dashboard version as MAJOR.MINOR.PATCH")
    return version


def release_source():
    require(not read("git", "status", "--porcelain", "--untracked-files=all", "--", "."),
            "Commit or move outstanding Garmin changes before signing")
    return read("git", "rev-parse", "HEAD").decode().strip()


def source_archive(source):
    # read() already runs under garmin/. Git scopes the archive to that directory.
    return read("git", "archive", "--format=tar", source)


def release_key(path):
    if path == Path("-"):
        require(not sys.stdin.isatty(), "Pipe the store key to standard input")
        der = sys.stdin.buffer.read(8192)
    else:
        require(path.is_file(), "Supply the Garmin Store PKCS#8 DER signing key with --key")
        der = path.read_bytes()
    public = subprocess.run(
        ["openssl", "pkey", "-inform", "DER", "-passin", "pass:", "-pubout", "-outform", "DER"],
        input=der, capture_output=True, timeout=10,
    )
    require(public.returncode == 0 and hashlib.sha256(public.stdout).hexdigest() == STORE_PUBLIC_KEY_SHA256,
            "Wrong Garmin signing key. Restore the store key from the private backup")
    return der


def devices_directory():
    parent = "Library/Application Support/Garmin" if sys.platform == "darwin" else ".Garmin"
    return Path.home() / parent / "ConnectIQ" / "Devices"


def expected_products(app, devices):
    application = ElementTree.parse(app / "manifest.xml").find(IQ + "application")
    require(application is not None and application.get("id") == APP_ID, "Wrong Boardsesh app ID")
    languages = {node.text for node in application.iter(IQ + "language")}
    products = {}
    for product in application.iter(IQ + "product"):
        model = product.attrib["id"]
        require(model not in products and re.fullmatch("[a-z0-9]+", model), "Invalid or duplicate model")
        profile = json.loads((devices / model / "compiler.json").read_text())
        parts = {
            part["number"] for part in profile["partNumbers"]
            if languages.intersection(language["code"] for language in part["languages"])
        }
        require(parts, f"No compatible part numbers for {model}")
        products[model] = sorted(parts)
    require(products, "Empty Garmin product list")
    return products


def test_names(app):
    names = []
    for path in (app / "tests").rglob("*.mc"):
        source = path.read_text()
        declarations = re.findall(r"(?m)^\s*\(:test\)\s+function\s+(\w+)\(", source)
        require(len(declarations) == len(re.findall(r"(?m)^\s*\(:test\)", source)),
                f"Unrecognized test declaration in {path.name}")
        names.extend(declarations)
    require(names and len(set(names)) == len(names), "Missing or duplicate Monkey C tests")
    return sorted(names)


def check_report(report, names, status):
    # SDK 9.2.0's launcher can return 1 on a successful suite. Require every
    # named row AND the terminal counts rather than trusting the exit status.
    count = len(names)
    expected = f"Ran {count} tests\n\nPASSED (passed={count}, failed=0, errors=0)"
    sections = re.split(r"(?m)^RESULTS[ \t]*$", report)
    require(status in (0, 1) and len(sections) == 2 and report.strip().endswith(expected)
            and not re.search(r"(?m)^(?:FAILED|ERROR|FAIL)\b", report),
            f"Expected {count} passing simulator tests (monkeydo exit {status})")
    table = sections[1].strip()[:-len(expected)].splitlines()
    require(table and table[0].split() == ["Test:", "Status:"]
            and sorted(line.split() for line in table[1:]) == [[name, "PASS"] for name in names],
            "Simulator results differ from the expected passing test list")


def compile_app(app, key, target, *options):
    subprocess.run(["vp", "exec", "monkeyc", "-f", app / "monkey.jungle",
                    "-y", key, "-o", target, *options], check=True, timeout=600)


def simulate(app, scratch, test_key):
    names = test_names(app)
    program = scratch / "tests.prg"
    compile_app(app, test_key, program, "-d", "fenix7", "-t")
    result = subprocess.run(["vp", "exec", "monkeydo", program, "fenix7", "-t"],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, timeout=180)
    try:
        check_report(result.stdout, names, result.returncode)
    except ValueError:
        print(result.stdout, file=sys.stderr)
        raise
    print(f"fenix7 simulator passed all {len(names)} tests")
    return result.stdout


def verify_package(package, products, key):
    # Connect IQ 9 uses 7-Zip archives. Read individual files without extracting
    # the SDK's intermediate debug files or trusting archive paths on disk.
    def member(name):
        return read("bsdtar", "-xOf", package, name)

    public_key = read("openssl", "pkey", "-in", key, "-inform", "DER", "-pubout", "-outform", "DER")
    require(member("dev_key.pub") == public_key and member("manifest.sig2"), "Missing or wrong package signer")
    application = ElementTree.fromstring(member("manifest.xml")).find(IQ + "application")
    require(application is not None and application.get("id") == APP_ID, "Wrong exported app ID")
    remaining = {part for parts in products.values() for part in parts}
    for product in application.iter(IQ + "product"):
        part = product.attrib["partNumber"]
        require(part in remaining and product.get("sig2"), f"Unexpected, duplicate or unsigned part {part}")
        remaining.remove(part)
        program = product.attrib["filename"]
        require(program == f"{part}/{package.stem}.prg", f"Unexpected program path for {part}")
        binary = member(program)
        require(PRODUCTION in binary and b"your-staging-host.example" not in binary,
                f"Wrong backend for {part}")
        require(member(product.attrib["fitContributions"]), f"Missing FIT metadata for {part}")
    require(not remaining, f"Missing part numbers {sorted(remaining)}")
    return hashlib.sha256(public_key).hexdigest()


def build(version, key_path):
    source = release_source()
    key_bytes = release_key(key_path) if version else None
    compiler = read("vp", "exec", "monkeyc", "--version").decode().strip()
    require(compiler.endswith("version: " + SDK), f"Select Connect IQ {SDK} in SDK Manager, found {compiler}")
    output = APP / "bin"
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ciq-", dir=output) as directory:
        scratch = Path(directory)
        app = scratch / "garmin"
        app.mkdir()
        subprocess.run(["bsdtar", "-xf", "-", "-C", app], input=source_archive(source), check=True)
        products = expected_products(app, devices_directory())
        temporary_key = scratch / "test.der"
        pem = read("openssl", "genrsa", "4096")
        subprocess.run(["openssl", "pkcs8", "-topk8", "-nocrypt", "-outform", "DER",
                        "-out", temporary_key], input=pem, check=True)
        report = simulate(app, scratch, temporary_key)
        package = scratch / "boardsesh.iq"
        signer = temporary_key
        if key_bytes:
            # The SDK requires a file. Keep it in the private build directory
            # only during export, outside both the source tree and the bundle.
            signer = scratch / "store.der"
            signer.touch(mode=0o600, exist_ok=False)
            signer.write_bytes(key_bytes)
        try:
            compile_app(app, signer, package, "-e", "-r")
            signer_digest = verify_package(package, products, signer)
            if version:
                require(signer_digest == STORE_PUBLIC_KEY_SHA256, "Exported store signer mismatch")
        finally:
            signer.unlink(missing_ok=True)
        print(f"Verified {len(products)} models, {sum(map(len, products.values()))} device variants")
        bundle = scratch / "bundle"
        bundle.mkdir()
        digest = hashlib.sha256(package.read_bytes()).hexdigest()
        package.rename(bundle / package.name)
        (bundle / "SHA256SUMS").write_text(f"{digest}  {package.name}\n")
        (bundle / "tests.txt").write_text(report)
        metadata = dict(version=version, source=source, appId=APP_ID, sdk=SDK,
                        sha256=digest, signerPublicKeySha256=signer_digest, products=products)
        (bundle / "release.json").write_text(json.dumps(metadata, indent=2) + "\n")
        shutil.copyfile(app / "listing.md", bundle / "listing.md")
        if not version:
            print("Rehearsal passed. The throwaway key and bundle will be discarded.")
            return
        destination = output / f"store-{version}-{source[:12]}"
        bundle.rename(destination)
        print(f"Ready for hardware QA and dashboard upload: {destination}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("verify", help="Rehearse with a throwaway key, discarding the package")
    export = commands.add_parser("export", help="Create a signed Store candidate from committed source")
    export.add_argument("version", type=version_label)
    export.add_argument("--key", type=Path, required=True, help="Store DER file or - for standard input")
    args = parser.parse_args()
    if args.action == "verify":
        build(None, None)
    else:
        build(args.version, args.key)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError, ElementTree.ParseError, KeyError) as error:
        sys.exit(f"Garmin Store build failed: {error}")
