#!/bin/sh
# Intérprete del runtime aprobado de CAT-Net v2 (Python 3.6 / torch 1.1.0 / torchvision 0.3.0, CPU).
# Es el sistema de archivos de una imagen python:3.6-slim-buster copiado en /opt/catnet/root y
# ejecutado con su propio cargador. `--library-path` aplica sus bibliotecas solo a este proceso: los
# que Python lance usan las del worker. No necesita Docker ni privilegios.
#
# Igual que el envoltorio Docker (runtime_python_docker.py): el upstream resuelve
# experiments/CAT_full.yaml relativo al directorio de trabajo, así que se entra en el checkout
# (CATNET_SOURCE_DIR), sin escribir bytecode y con la caché de matplotlib en /tmp.
R=/opt/catnet/root
if [ -n "$CATNET_SOURCE_DIR" ]; then
  cd "$CATNET_SOURCE_DIR" || exit 1
fi
export PYTHONDONTWRITEBYTECODE=1 MPLCONFIGDIR=/tmp/catnet-matplotlib
exec "$R/lib/x86_64-linux-gnu/ld-2.28.so" \
  --library-path "$R/usr/local/lib:$R/lib/x86_64-linux-gnu:$R/usr/lib/x86_64-linux-gnu" \
  "$R/usr/local/bin/python3.6" "$@"
