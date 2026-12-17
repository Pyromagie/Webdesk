#!/bin/sh
# Builds the ready-to-run packages for this machine's CPU into dist/. Only needs Docker.
#   webdesk-linux-<arch>.tar.gz       glibc 2.28 or newer (nearly every distribution since 2018)
#   webdesk-linux-<arch>-musl.tar.gz  Alpine and other musl systems
# Both contain their own Node.js, so nothing has to be compiled or installed on the target.
set -eu
cd "$(dirname "$0")/.."
NODE_VERSION=26.15.0

case "$(uname -m)" in
  x86_64) arch=x64 machine=x86_64 ;;
  aarch64) arch=arm64 machine=aarch64 ;;
  *) echo "Unsupported CPU: $(uname -m)" >&2 && exit 1 ;;
esac

# Runs inside the build container, after node and npm are in the PATH.
# shellcheck disable=SC2016
package='
app=/build/webdesk
mkdir -p "$app/bin" && cd "$app"
cp -R /src/LICENSE /src/package.json /src/package-lock.json /src/server.js /src/gateway /src/worker /src/public .
npm ci --omit=dev --no-audit --no-fund
cp "$(command -v node)" bin/node

# bring along every library that is not part of libc, because small systems lack them
mkdir lib
for library in $(ldd bin/node node_modules/node-pty/build/Release/pty.node | grep -oE "/[^ ]*/lib(atomic|stdc\+\+|gcc_s)\.so\.[0-9]+" | sort -u); do
  cp -L "$library" lib/
done
patchelf --set-rpath "\$ORIGIN/../lib" bin/node
patchelf --set-rpath "\$ORIGIN/../../../../lib" node_modules/node-pty/build/Release/pty.node

# keep only what is needed at runtime
rm -rf package-lock.json node_modules/.bin node_modules/.package-lock.json
cd node_modules
rm -rf @types node-addon-api dompurify marked
rm -rf monaco-editor/dev monaco-editor/esm monaco-editor/monaco.d.ts
mv node-pty/build/Release/pty.node /build/
for part in build prebuilds deps src third_party scripts typings binding.gyp node-addon-api; do rm -rf "node-pty/$part"; done
mkdir -p node-pty/build/Release && mv /build/pty.node node-pty/build/Release/

cd "$app"
bin/node -e "for (const name of [\"node-pty\", \"express\", \"ws\", \"busboy\"]) require(name)"
chown -R 0:0 . && chmod -R u=rwX,go=rX .
ldd bin/node node_modules/node-pty/build/Release/pty.node
tar -czf "/dist/$NAME.tar.gz" -C /build webdesk
chown "$OWNER" "/dist/$NAME.tar.gz"
'

# build <image> <package name> <commands that provide node>
build() {
  docker run --rm -v "$PWD:/src:ro" -v "$PWD/dist:/dist" \
    -e NAME="$2" -e OWNER="$(id -u):$(id -g)" -e NODE_VERSION="$NODE_VERSION" -e ARCH="$arch" \
    "$1" sh -euc "mkdir -p /build/webdesk; $3 $package"
}

mkdir -p dist

# shellcheck disable=SC2016
build "quay.io/pypa/manylinux_2_28_$machine" "webdesk-linux-$arch" '
url="https://nodejs.org/dist/v$NODE_VERSION"
file="node-v$NODE_VERSION-linux-$ARCH.tar.gz"
cd /tmp
curl -fsSLO "$url/$file"
curl -fsSL "$url/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -
mkdir /node && tar -xzf "$file" -C /node --strip-components=1
cp /node/LICENSE /build/webdesk/NODE-LICENSE
export PATH="/node/bin:$PATH"
'

# shellcheck disable=SC2016
build "node:$NODE_VERSION-alpine" "webdesk-linux-$arch-musl" '
apk add --no-cache build-base patchelf python3 tar >/dev/null
wget -qO /build/webdesk/NODE-LICENSE "https://raw.githubusercontent.com/nodejs/node/v$NODE_VERSION/LICENSE"
'

(cd dist && sha256sum webdesk-linux-*.tar.gz >SHA256SUMS)
ls -lh dist
