#!/usr/bin/env bash
# 重新打包 vendor/（编辑器、解压）：bash code/run/src/build.sh
set -e; cd "$(dirname "$0")"; T=$(mktemp -d); cp editor.js zstd.js "$T"; cd "$T"; npm init -y >/dev/null
npm i --silent esbuild codemirror @codemirror/lang-cpp @codemirror/lang-python @codemirror/state @codemirror/view @codemirror/commands @codemirror/language @codemirror/autocomplete @codemirror/lint @codemirror/search @lezer/highlight fzstd
npx esbuild editor.js zstd.js --bundle --minify --format=esm --target=es2021 --legal-comments=none --outdir="$OLDPWD/../vendor"
