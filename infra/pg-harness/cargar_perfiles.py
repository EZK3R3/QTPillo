"""Carga con el loader de PixelGuard la proyección perfil_por_id() de cada perfil sembrado.

Uso: python cargar_perfiles.py <perfiles.json>

El JSON es la salida de run.sh: una fila de antifraude.perfil_por_id() por perfil vigente o
retirado, leída como qtpillo_worker, más su `estado`. Cada fila pasa por
qtpillo_pixelguard.perfil.cargar_perfil, el mismo loader que usa el worker. Falla si el
perfil vigente no carga, si otro perfil no carga por una causa distinta de la descrita abajo
o si algún modelo trae metadatos dentro de `insumos`.

Un pipeline sin bloque `captura` (anterior al pipeline v3) no puede cargar un perfil cuyos
umbrales declaran señales de captura: el loader exige ese bloque y la configuración
publicada es inmutable. Esos perfiles, siempre retirados, se informan y no hacen fallar la
comprobación.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "pixelguard" / "src"))

from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402

SENALES_CAPTURA = {"captura_en_vivo", "precision_gps", "hash_coincide"}


def main() -> int:
    filas = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    fallos = 0
    cargados = 0
    if sum(1 for fila in filas if fila.get("estado") == "vigente") != 1:
        fallos += 1
        print("  no hay exactamente un perfil vigente")
    for fila in filas:
        estado = fila.pop("estado")
        clave = fila["clave"]
        version = fila["pipeline"].get("version")
        for modelo in fila["modelos"]:
            if any(not isinstance(insumo, str) for insumo in modelo.get("insumos", [])):
                fallos += 1
                print(f"  {clave}: {modelo['clave']}@{modelo['etapa']} trae metadatos dentro de insumos")
        sin_captura = ("captura" not in fila["pipeline"]
                       and SENALES_CAPTURA & set(fila["umbrales"].get("senales", {})))
        try:
            cargar_perfil(fila)
        except Exception as exc:  # noqa: BLE001 - se informa cualquier rechazo del loader
            if sin_captura and estado == "retirado" and "captura" in str(exc):
                print(f"  {clave} ({version}, {estado}): no cargable, pipeline sin bloque captura")
                continue
            fallos += 1
            print(f"  {clave} ({version}, {estado}): FALLA {type(exc).__name__}: {exc}")
            continue
        cargados += 1
        print(f"  {clave} ({version}, {estado}): carga")
    print(f"perfiles: {len(filas)} · cargan: {cargados} · fallos: {fallos}")
    return 1 if fallos else 0


if __name__ == "__main__":
    sys.exit(main())
