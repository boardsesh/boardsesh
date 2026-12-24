FROM debian:trixie-slim@sha256:a99cfc517144bc59b1978475ec53b46ecabec7e43635402ee5b77cc54cd1b20a

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ffmpeg ca-certificates \
 && ffmpeg -hide_banner -filters | grep -qw zscale \
 && ffmpeg -hide_banner -encoders | grep -qw libx264 \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY source.py encode.py server.py ./
USER 65534:65534
EXPOSE 8080
ENTRYPOINT ["python3", "-B", "server.py"]
