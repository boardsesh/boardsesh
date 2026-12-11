`wled-update-form.html.gz` contains the exact opening update-form element from
[WLED's supported source revision](https://github.com/wled/WLED/blob/29b389df1c1aaec6ff53aea742d17063b985906c/wled00/data/update.htm#L132).
The source blob is `3465d6b74cae05ce5ce8691d79440d1b6535222d`. WLED's
[`handleStaticContent`](https://github.com/wled/WLED/blob/29b389df1c1aaec6ff53aea742d17063b985906c/wled00/wled_server.cpp)
serves the update page with `Content-Encoding: gzip`, including when the client
does not advertise an encoding. This small excerpt preserves the actual
`./update` action and `multipart/form-data` enctype used by installer preflight.

`over-limit.txt.gz` contains 4,194,305 ASCII `x` bytes, one byte beyond the native
response limit. Both fixtures use Python `gzip.compress(payload, mtime=0)`.
They are test inputs only and are excluded by the pod's `*.swift` source glob.
