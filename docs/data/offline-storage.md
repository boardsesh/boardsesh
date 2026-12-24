# Offline catalogue storage checks

The mobile downloader checks free space before a board transfer and again after the downloaded
file passes its encoding and size checks. Each check uses the free space reported by the device
at that point. The download prompt continues to show the compressed transfer size.

| File state | Additional free space estimated |
| --- | --- |
| Pending download with a known decoded size | Decoded bytes plus the larger of decoded bytes or stored bytes |
| Pending identity download | Twice the stored bytes |
| Older gzip file with no decoded size | Six times the stored bytes until the file lands |
| Verified layout already on disk | Its measured size for database growth |
| Grades file already in use with the exact key and decoded size | Its decoded size for database growth |

The layout may be importing while grades download. Add both estimates and one 32 MiB allowance
for SQLite side files and filesystem rounding. Skip grades that the engine cannot import because
their schema is too old. For a 103 MB download that expands to 271 MB, the layout alone needs
about 576 MB free to start and about 305 MB free once downloaded.

Before downloading a layout or importing a new or retained copy, the app checks whether
inactive files could cover a shortfall. If so, it removes the oldest eligible files first
and measures actual free space after each removal. If the operation still could not fit
even with all eligible files removed, the app keeps them available for other boards.
The usual retention limit still applies after a successful download.

Both transfer and failure reports count the completed transfer if the second check refuses the import.
The verified layout keeps its completion marker for a later attempt. The downloader cleans up a
new grades file if it cannot hand it to the engine. During a sync cycle, the downloader excludes
files in use from eviction so another size can use them. Startup cleanup and Clear cached
images also skip active transfers, verified files in use and their completion markers.

These checks estimate database growth from a decoded snapshot. The actual import depends on the
board size, existing rows, indexes and SQLite journaling. A check cannot reserve disk space against
other writers. Use [device measurements](offline-bulk-validation.md) for peak storage evidence.
