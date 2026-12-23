#!/bin/sh
# Copies what the data generator needs into the current directory (a reportage
# case workspace), so the generator runs with that directory as its project root
# and writes only there. The committed output is copied to expected/ for comparison.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p scripts expected
cp "$root/scripts/generate_data.py" scripts/
cp -R "$root/models" models
cp -R "$root/public/data/." expected/
# Quint is resolved from node_modules/.bin; share the project's install read-only.
ln -s "$root/node_modules" node_modules
