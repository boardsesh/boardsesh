#!/usr/bin/env python3
"""Download exact CI artifact IDs; expose bounded, regular JUnit XML only.

Invoked from the trusted workflow checkout, never a PR head. Artifact ZIP paths
are not extraction destinations and artifact contents are never executed.
"""

import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tempfile
import threading
import zipfile

MAX_ARCHIVES = 128
MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
MAX_XML_BYTES = 64 * 1024 * 1024
MAX_TOTAL_XML_BYTES = 256 * 1024 * 1024
MAX_ENTRIES = 4096


def download_archive(repository, artifact_id, destination):
    with subprocess.Popen(
        ['gh', 'api', f'repos/{repository}/actions/artifacts/{artifact_id}/zip'],
        stdout=subprocess.PIPE,
    ) as process:
        deadline = threading.Timer(60, process.kill)
        deadline.start()
        try:
            received = 0
            with destination.open('xb') as archive:
                while chunk := process.stdout.read(65536):
                    received += len(chunk)
                    if received > MAX_ARCHIVE_BYTES:
                        raise ValueError('Test artifact archive exceeds size limit')
                    archive.write(chunk)
            if process.wait(timeout=5) != 0:
                raise RuntimeError(f'Cannot download selected test artifact {artifact_id}')
        finally:
            deadline.cancel()
            if process.poll() is None:
                process.kill()
            process.wait()


def main():
    supplied_ids = os.environ['ARTIFACT_IDS'].split(',')
    if not 1 <= len(supplied_ids) <= MAX_ARCHIVES or any(
        not re.fullmatch(r'[1-9][0-9]{0,15}', artifact_id) for artifact_id in supplied_ids
    ) or len(set(supplied_ids)) != len(supplied_ids):
        raise ValueError('Invalid selected artifact IDs')
    repository = os.environ['GITHUB_REPOSITORY']
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repository):
        raise ValueError('Invalid artifact repository')
    runner_temp = Path(os.environ['RUNNER_TEMP'])
    output = runner_temp / 'ci-test-results'
    output.mkdir()
    count = 0
    total_bytes = 0
    with tempfile.TemporaryDirectory(prefix='ci-test-artifacts-', dir=runner_temp) as scratch:
        for artifact_id in supplied_ids:
            downloaded = Path(scratch) / f'{artifact_id}.zip'
            download_archive(repository, artifact_id, downloaded)
            archive_xml_count = 0
            with zipfile.ZipFile(downloaded) as archive:
                entries = archive.infolist()
                if len(entries) > MAX_ENTRIES:
                    raise ValueError('Test artifact contains too many entries')
                for member in entries:
                    if member.is_dir() or not member.filename.lower().endswith('.xml'):
                        continue
                    path = PurePosixPath(member.filename)
                    file_type = stat.S_IFMT(member.external_attr >> 16)
                    if path.is_absolute() or '..' in path.parts or '\\' in member.filename or file_type not in (0, stat.S_IFREG):
                        raise ValueError('Unsafe XML member in test artifact')
                    if member.flag_bits & 1 or member.file_size > MAX_XML_BYTES or total_bytes + member.file_size > MAX_TOTAL_XML_BYTES:
                        raise ValueError('Test artifact XML exceeds limits or is encrypted')
                    with archive.open(member) as stream:
                        contents = stream.read(MAX_XML_BYTES + 1)
                    total_bytes += len(contents)
                    count += 1
                    if len(contents) > MAX_XML_BYTES or total_bytes > MAX_TOTAL_XML_BYTES or count > MAX_ENTRIES:
                        raise ValueError('Test artifact XML exceeds limits')
                    # Generated names retain every XML member, even when paths
                    # collide across shards. No ZIP path reaches the filesystem.
                    (output / f'{count:06d}.xml').write_bytes(contents)
                    archive_xml_count += 1
            downloaded.unlink()
            if archive_xml_count == 0:
                raise ValueError(f'Selected test artifact {artifact_id} contains no regular XML')
    print(f'Downloaded {len(supplied_ids)} selected artifacts; retained {count} XML reports.')


if __name__ == '__main__':
    main()
