#!/usr/bin/env bash
set -euo pipefail

trunk_version=0.22.1
bindgen_version=0.2.130
binaryen_version=version_131
binaryen_sha=b5bf1f0eaf17c63ee588ff7a5954dc8f6ce2c26989051c66f24dfe9ece3e46db

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

[[ $(uname -sm) == "Linux x86_64" ]] || fail "only Linux x86_64 is pinned, got $(uname -sm)"

export RUSTUP_AUTO_INSTALL=0
bin=${CARGO_HOME:-$HOME/.cargo}/bin
mkdir -p "$bin"
export PATH=$bin:$PATH

if [[ $(trunk --version 2>/dev/null || true) != "trunk $trunk_version" ]]; then
  cargo install --locked --force trunk --version "=$trunk_version"
fi
if [[ $(wasm-bindgen --version 2>/dev/null || true) != "wasm-bindgen $bindgen_version" ]]; then
  cargo install --locked --force wasm-bindgen-cli --version "=$bindgen_version"
fi

home=$HOME/.local/opt
name=binaryen-$binaryen_version-x86_64-linux.tar.gz
url=https://github.com/WebAssembly/binaryen/releases/download/$binaryen_version/$name
if ! "$bin/wasm-opt" --version 2>/dev/null | grep -Fq "($binaryen_version)"; then
  mkdir -p "$home"
  tmp=$(mktemp -d "$home/tmp.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  curl --proto '=https' --tlsv1.2 -fsSL -o "$tmp/$name" "$url"
  if ! echo "$binaryen_sha  $tmp/$name" | sha256sum -c --status; then
    fail "$name does not match its pinned sha256; not installed"
  fi
  tar -xzf "$tmp/$name" -C "$tmp"
  rm -rf "$home/binaryen-$binaryen_version"
  mv "$tmp/binaryen-$binaryen_version" "$home/binaryen-$binaryen_version"
  ln -sf "$home/binaryen-$binaryen_version/bin/wasm-opt" "$bin/wasm-opt"
fi

[[ $(trunk --version) == "trunk $trunk_version" ]] || fail "trunk is not $trunk_version"
[[ $(wasm-bindgen --version) == "wasm-bindgen $bindgen_version" ]] || fail "wasm-bindgen is not $bindgen_version"
"$bin/wasm-opt" --version | grep -Fq "($binaryen_version)" || fail "wasm-opt is not $binaryen_version"
echo "ok: trunk $trunk_version, wasm-bindgen $bindgen_version, wasm-opt $binaryen_version in $bin"
