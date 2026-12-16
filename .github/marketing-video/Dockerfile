# Match the Playwright package in the trusted checkout.
ARG PLAYWRIGHT
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT}-noble
RUN apt-get update && apt-get install --no-install-recommends -y ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENTRYPOINT ["node", "--import", "tsx", "scripts/marketing-video.ts", "assemble"]
