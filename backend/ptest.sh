#!/bin/zsh
# Runs every backend test file in 4 parallel parts, each with its own database. Fails if any part fails.
# usage: ./ptest.sh [prefix]   (a different prefix keeps two runs apart)
cd "$(dirname "$0")"
P=${1:-main}; OUT=$(mktemp -d); N=4; i=0
typeset -A part
for f in $(ls -S tests/test_*.py); do k=$((i % N)); part[$k]="${part[$k]} $f"; i=$((i+1)); done
pids=()
for k in 0 1 2 3; do
  DATABASE_URL="postgresql+psycopg://fulcrum:fulcrum@localhost:5432/${P}$k" PYTHONDONTWRITEBYTECODE=1 \
    uv run --frozen pytest -q -p no:cacheprovider ${=part[$k]} > $OUT/$k.log 2>&1 &
  pids+=($!)
done
rc=0; for p in $pids; do wait $p || rc=1; done
for k in 0 1 2 3; do echo "== part $k"; [ $rc = 0 ] && tail -1 $OUT/$k.log || tail -40 $OUT/$k.log; done
echo "exit $rc"; exit $rc
