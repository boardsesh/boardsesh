#!/usr/bin/env bash
set -euo pipefail
version="$(node -p "require('@playwright/test/package.json').version")"
docker build --build-arg "PLAYWRIGHT=$version" -t boardsesh-video-render .github/marketing-video
