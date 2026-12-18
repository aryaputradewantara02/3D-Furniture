#!/usr/bin/env bash
# Pasang mesin ekspor InCAD di dalam folder proyek (tanpa root):
#   - CadCraft 0.21.0 (versi dikunci, cek SHA256) → gambar kerja 2D DXF/DWG/PDF/SVG/PNG
#   - venv Python 3.12 + build123d + ezdxf → solid 3D STEP/GLB/STL
# Jalankan: bash engine/setup.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
TOOLS="$ROOT/.tools"; mkdir -p "$TOOLS"
V=0.21.0
if [ ! -x "$TOOLS/cadcraft-$V-linux-x86_64/bin/cadcraft-cli" ]; then
  cd "$TOOLS"
  B=https://github.com/storytold/cadcraft/releases/download/v$V
  curl -sSLO "$B/cadcraft-$V-linux-x86_64.tar.gz"
  curl -sSLO "$B/SHA256SUMS.txt"
  grep " cadcraft-$V-linux-x86_64.tar.gz\$" SHA256SUMS.txt | sha256sum -c -
  tar xzf "cadcraft-$V-linux-x86_64.tar.gz" && rm -f "cadcraft-$V-linux-x86_64.tar.gz"
fi
ln -sfn "$TOOLS/cadcraft-$V-linux-x86_64/bin/cadcraft-cli" "$TOOLS/cadcraft-cli"
"$TOOLS/cadcraft-cli" --version
if [ ! -x "$ROOT/.venv/bin/python" ]; then python3.12 -m venv "$ROOT/.venv"; fi
"$ROOT/.venv/bin/pip" install -q --upgrade pip
"$ROOT/.venv/bin/pip" install -q "build123d==0.9.*" "ezdxf>=1.3"
"$ROOT/.venv/bin/python" -c "import build123d, ezdxf; print('build123d', build123d.__version__, '| ezdxf', ezdxf.__version__)"
