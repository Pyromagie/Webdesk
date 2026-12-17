#!/bin/sh
# Installs the packages from dist/ on several distributions (in containers) and runs the system test there.
# Usage: scripts/test-release.sh [image ...]
set -eu
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- debian:10-slim debian:13-slim ubuntu:20.04 ubuntu:24.04 rockylinux:8 fedora:latest \
  archlinux:latest opensuse/leap:15.6 alpine:3.18 alpine:latest

# What the test itself needs; WebDesk's own requirements are the installer's job.
prepare='
if command -v apt-get; then
  grep -q buster /etc/os-release && sed -i "s/deb.debian.org/archive.debian.org/; s/security.debian.org/archive.debian.org/" /etc/apt/sources.list
  apt-get update && apt-get install -y curl ca-certificates
elif command -v dnf; then dnf install -y shadow-utils util-linux passwd findutils
elif command -v zypper; then zypper -n install shadow util-linux findutils
elif command -v apk; then apk add curl shadow
fi >/dev/null 2>&1'

failed=''
for image in "$@"; do
  echo "=== $image"
  docker run --rm -e WEBDESK_SYSTEM_TEST=1 -e WEBDESK_DOWNLOAD_URL=file:///dist \
    -v "$PWD/dist:/dist:ro" -v "$PWD/install.sh:/install.sh:ro" -v "$PWD/test/system:/test:ro" "$image" \
    sh -euc "$prepare
      sh /install.sh
      timeout 120 /opt/webdesk/bin/node --test --test-timeout=60000 --test-reporter=spec /test/system.test.js" ||
    failed="$failed $image"
done
[ -z "$failed" ] || { echo "FAILED:$failed" && exit 1; }
echo "All passed."
