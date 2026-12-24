#!/bin/sh
# Downloads and builds everything the sandbox needs into .toolchain (nothing is installed system-wide).
# Takes 10 to 20 minutes. Needs git, curl, perl, Node 22 or newer and a C compiler (on macOS: xcode-select --install).
set -eu
VERSION=v1.2.0
cd "$(dirname "$0")/.."
T="$PWD/.toolchain"; UP="$T/upstream"
mkdir -p "$T/viceroy"
export CARGO_HOME="$T/cargo" RUSTUP_HOME="$T/rustup" PATH="$T/cargo/bin:$PATH"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)  HOST=aarch64-apple-darwin;      VICEROY=darwin-arm64 ;;
  Darwin-x86_64) HOST=x86_64-apple-darwin;       VICEROY=darwin-amd64 ;;
  Linux-x86_64)  HOST=x86_64-unknown-linux-gnu;  VICEROY=linux-amd64 ;;
  Linux-aarch64) HOST=aarch64-unknown-linux-gnu; VICEROY=linux-arm64 ;;
  *) echo "Only macOS and Linux are supported."; exit 1 ;;
esac
[ -x "$T/cargo/bin/rustup" ] || curl -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal --default-toolchain none
[ -d "$UP" ] || git clone -q --depth 1 --branch "$VERSION" https://github.com/IABTechLab/trusted-server "$UP"
V=$(awk '/viceroy/{print $2}' "$UP/.tool-versions")
[ -x "$T/viceroy/viceroy" ] || curl -sSfL "https://github.com/fastly/Viceroy/releases/download/v$V/viceroy_v${V}_$VICEROY.tar.gz" | tar xz -C "$T/viceroy"

build() { # source folder, target folder
  ( cd "$1"
    cargo build --locked --release -p trusted-server-adapter-axum --features geo-cloudfront --target "$HOST" --target-dir "$2"
    cargo build --locked --release -p trusted-server-adapter-fastly --target wasm32-wasip1 --target-dir "$2" )
}
build "$UP" "$T/target"
( cd "$UP" && cargo build --locked --release -p trusted-server-cli --target "$HOST" --target-dir "$T/target" )

# Step and Slow: identical source, except that three time limits become one hour so requests can be paused.
[ -d "$T/step-src" ] || git -C "$UP" worktree add --detach -q "$T/step-src" "$VERSION"
SRC="$T/step-src/crates/trusted-server-core/src"
perl -pi -e 's/^(pub const (?:STREAMED|BUFFERED)_TIMEOUT: Duration = Duration::from_secs\()(?:60|15)\)/${1}3600)/' "$SRC/outbound.rs"
perl -pi -e 's/^(pub const RESPONSE_WRITE_DEADLINE: Duration = Duration::from_secs\()60\)/${1}3600)/' "$SRC/edge_app.rs"
[ "$(cat "$SRC/outbound.rs" "$SRC/edge_app.rs" | grep -cE '^pub const (STREAMED_TIMEOUT|BUFFERED_TIMEOUT|RESPONSE_WRITE_DEADLINE).*from_secs\(3600\)')" = 3 ] || { echo "The time limits were not found in the source."; exit 1; }
TRUSTED_SERVER__GIT_VERSION="$VERSION-step" build "$T/step-src" "$T/target-step"
echo "Done. Start with ./run.sh"
