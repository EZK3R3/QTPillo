"""Instala el par EgoBlur Gen2 del worker desde la descarga oficial, sin red.

Busca ``ego_blur_face_gen2.jit`` y ``ego_blur_lp_gen2.jit``, sueltos o dentro de sus zip oficiales,
en las rutas de ``--desde`` (por defecto, la carpeta de descargas del usuario). Cada archivo debe
coincidir en tamaño y SHA-256 con el par homologado del proyecto (``PAR_HOMOLOGADO``); se copia con
escritura atómica a la ruta que usa el worker: ``NEURALMASK_EGOBLUR_ROSTRO_JIT`` y
``NEURALMASK_EGOBLUR_PLACA_JIT``, o ``<MODELOS_DIR>/egoblur-gen2-{rostro,placa}.jit`` (por defecto
``~/.qtpillo/modelos``). Con ``--env-archivo`` añade al ``.env.worker.local`` las rutas que no estén
declaradas; nunca reemplaza un valor existente ni escribe secretos.

No descarga nada: los pesos se obtienen con el formulario de Project Aria (licencia Apache-2.0) y
nunca entran en git. El manifiesto operativo lo materializa después ``smoke_egoblur.py``
(``scripts/instalar_egoblur.sh`` encadena runtime, pesos y smoke).

Sales: 0 instalado o ya instalado | 2 falta algún archivo | 3 algún archivo no coincide con el par
homologado (no se escribe nada de ese artefacto) | 1 error de escritura o de espacio.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path
from typing import BinaryIO, Iterator

#: Par Gen2 homologado del proyecto: la descarga oficial de Project Aria medida el 2026-09-26
#: (``ego_blur_face_gen2.zip`` y ``ego_blur_lp_gen2.zip``). Otro par exige un nuevo ciclo de
#: homologación (docs/instalacion-egoblur.md) y actualizar estos valores en el mismo cambio.
PAR_HOMOLOGADO = {
    "rostro": {
        "oficial": "ego_blur_face_gen2.jit",
        "zip": "ego_blur_face_gen2.zip",
        "destino": "egoblur-gen2-rostro.jit",
        "variable": "NEURALMASK_EGOBLUR_ROSTRO_JIT",
        "tamano_bytes": 419594295,
        "sha256": "2ba183ff74a66752f6457846efb4379b351727d1c9eaef461ed4be8db18cc2e8",
    },
    "placa": {
        "oficial": "ego_blur_lp_gen2.jit",
        "zip": "ego_blur_lp_gen2.zip",
        "destino": "egoblur-gen2-placa.jit",
        "variable": "NEURALMASK_EGOBLUR_PLACA_JIT",
        "tamano_bytes": 419594103,
        "sha256": "1d6b3fc37fce4158d3b7d4a364290cfeeccc86a9cd84a376c443d560f11497f4",
    },
}
URL_OBTENCION = "https://www.projectaria.com/tools/egoblur/"
MARGEN_ESPACIO = 64 * 1024 * 1024
BLOQUE = 1 << 20


class ErrorInstalacion(Exception):
    def __init__(self, codigo: int, mensaje: str) -> None:
        super().__init__(mensaje)
        self.codigo = codigo


def directorio_modelos(env: dict[str, str]) -> Path:
    valor = (env.get("MODELOS_DIR") or "").strip()
    return Path(valor).expanduser() if valor else Path.home() / ".qtpillo" / "modelos"


def destino_de(artefacto: dict, env: dict[str, str]) -> Path:
    valor = (env.get(artefacto["variable"]) or "").strip()
    return Path(valor).expanduser() if valor else directorio_modelos(env) / artefacto["destino"]


def descargas_por_defecto() -> list[Path]:
    return [p for p in (Path.home() / "Downloads", Path.home() / "Descargas") if p.is_dir()]


def candidatos(desde: list[Path], artefacto: dict) -> Iterator[tuple[str, Path, str | None]]:
    """(origen, ruta, miembro): el JIT suelto, en una subcarpeta con su nombre o dentro de su zip."""
    vistos: set[tuple[str, str | None]] = set()

    def emitir(origen: str, ruta: Path, miembro: str | None):
        clave = (str(ruta.resolve()), miembro)
        if clave not in vistos:
            vistos.add(clave)
            yield origen, ruta, miembro

    def del_zip(ruta_zip: Path):
        try:
            with zipfile.ZipFile(ruta_zip) as z:
                for info in z.infolist():
                    if not info.is_dir() and Path(info.filename).name == artefacto["oficial"]:
                        yield from emitir("zip", ruta_zip, info.filename)
        except (zipfile.BadZipFile, OSError):
            return

    for base in desde:
        if base.is_file():
            if base.suffix.lower() == ".zip":
                yield from del_zip(base)
            elif base.name == artefacto["oficial"]:
                yield from emitir("jit", base, None)
            continue
        if not base.is_dir():
            continue
        for ruta in (base / artefacto["oficial"], base / Path(artefacto["oficial"]).stem / artefacto["oficial"]):
            if ruta.is_file():
                yield from emitir("jit", ruta, None)
        ruta_zip = base / artefacto["zip"]
        if ruta_zip.is_file():
            yield from del_zip(ruta_zip)


def _abrir(origen: str, ruta: Path, miembro: str | None) -> tuple[BinaryIO, zipfile.ZipFile | None]:
    if origen == "zip":
        z = zipfile.ZipFile(ruta)
        return z.open(miembro), z
    return ruta.open("rb"), None


def _tamano(origen: str, ruta: Path, miembro: str | None) -> int:
    if origen == "zip":
        with zipfile.ZipFile(ruta) as z:
            return z.getinfo(miembro).file_size
    return ruta.stat().st_size


def huella(ruta: Path) -> str:
    h = hashlib.sha256()
    with ruta.open("rb") as f:
        for bloque in iter(lambda: f.read(BLOQUE), b""):
            h.update(bloque)
    return h.hexdigest()


def ya_instalado(destino: Path, artefacto: dict) -> bool:
    return (destino.is_file() and destino.stat().st_size == artefacto["tamano_bytes"]
            and huella(destino) == artefacto["sha256"])


def copiar_verificado(origen: str, ruta: Path, miembro: str | None, destino: Path, artefacto: dict) -> bool:
    """Copia a ``<destino>.parcial`` calculando la huella; solo si coincide la mueve a ``destino``."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    libre = shutil.disk_usage(destino.parent).free
    if libre < artefacto["tamano_bytes"] + MARGEN_ESPACIO:
        raise ErrorInstalacion(1, f"espacio insuficiente en {destino.parent} "
                                  f"({libre // (1 << 20)} MB libres; hacen falta "
                                  f"{(artefacto['tamano_bytes'] + MARGEN_ESPACIO) // (1 << 20)} MB)")
    parcial = destino.with_name(destino.name + ".parcial")
    h = hashlib.sha256()
    lector, z = _abrir(origen, ruta, miembro)
    try:
        with lector, parcial.open("wb") as salida:
            for bloque in iter(lambda: lector.read(BLOQUE), b""):
                h.update(bloque)
                salida.write(bloque)
    except BaseException:
        parcial.unlink(missing_ok=True)
        raise
    finally:
        if z is not None:
            z.close()
    if parcial.stat().st_size != artefacto["tamano_bytes"] or h.hexdigest() != artefacto["sha256"]:
        parcial.unlink(missing_ok=True)
        return False
    os.replace(parcial, destino)
    return True


def instalar_artefacto(nombre: str, artefacto: dict, desde: list[Path], env: dict[str, str]) -> dict:
    destino = destino_de(artefacto, env)
    if ya_instalado(destino, artefacto):
        return {"artefacto": nombre, "estado": "ya_instalado", "destino": destino.as_posix(),
                "sha16": artefacto["sha256"][:16]}
    distintos = 0
    for origen, ruta, miembro in candidatos(desde, artefacto):
        if _tamano(origen, ruta, miembro) != artefacto["tamano_bytes"]:
            distintos += 1
            continue
        if copiar_verificado(origen, ruta, miembro, destino, artefacto):
            return {"artefacto": nombre, "estado": "instalado", "origen": origen,
                    "desde": ruta.as_posix(), "destino": destino.as_posix(),
                    "sha16": artefacto["sha256"][:16]}
        distintos += 1
    if distintos:
        raise ErrorInstalacion(3, f"{artefacto['oficial']}: hay archivos con ese nombre, pero ninguno "
                                  "coincide con el par homologado (tamaño o SHA-256); no se instaló nada. "
                                  "Si Meta publicó otra versión, hay que homologarla "
                                  "(docs/instalacion-egoblur.md)")
    raise ErrorInstalacion(2, f"no encontré {artefacto['oficial']} ni {artefacto['zip']} en: "
                              f"{', '.join(p.as_posix() for p in desde) or '(ninguna ruta)'}. "
                              f"Descárgalos en {URL_OBTENCION} (formulario y licencia Apache-2.0) "
                              "y vuelve a ejecutar, o indica la carpeta con --desde")


def completar_env(archivo: Path, valores: dict[str, str]) -> list[str]:
    """Añade al final las claves sin valor en ``archivo``; devuelve las añadidas (solo nombres)."""
    lineas = archivo.read_text(encoding="utf-8").splitlines() if archivo.is_file() else []
    presentes = set()
    for linea in lineas:
        texto = linea.strip()
        if texto.startswith("export "):
            texto = texto[len("export "):]
        if "=" in texto and not texto.startswith("#"):
            clave, valor = texto.split("=", 1)
            if valor.strip().strip("'\""):
                presentes.add(clave.strip())
    nuevas = [(clave, valor) for clave, valor in valores.items() if clave not in presentes]
    if not nuevas:
        return []
    while lineas and not lineas[-1].strip():
        lineas.pop()
    lineas.append("# EgoBlur Gen2 (redacción del worker): rutas añadidas por scripts/instalar_egoblur.sh.")
    lineas.extend(f"{clave}={valor}" for clave, valor in nuevas)
    archivo.parent.mkdir(parents=True, exist_ok=True)
    archivo.write_text("\n".join(lineas) + "\n", encoding="utf-8", newline="\n")
    return [clave for clave, _ in nuevas]


def main(argv: list[str] | None = None, env: dict[str, str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="instalar_egoblur.py",
        description="Instala el par EgoBlur Gen2 homologado desde la descarga oficial (sin red).")
    parser.add_argument("--desde", nargs="+", default=None,
                        help="carpetas o zip donde buscar (por defecto, Descargas/Downloads)")
    parser.add_argument("--cwd", default=None, help="base para resolver rutas relativas de --desde")
    parser.add_argument("--env-archivo", default=None,
                        help=".env.worker.local donde añadir las rutas que falten")
    parser.add_argument("--runtime-python", default=None,
                        help="intérprete del runtime aislado a declarar si falta EGOBLUR_RUNTIME_PYTHON")
    args = parser.parse_args(argv)
    env = dict(os.environ) if env is None else env
    base = Path(args.cwd) if args.cwd else Path.cwd()
    desde = ([p if p.is_absolute() else base / p for p in (Path(x).expanduser() for x in args.desde)]
             if args.desde else descargas_por_defecto())
    codigo = 0
    for nombre, artefacto in PAR_HOMOLOGADO.items():
        try:
            print(json.dumps(instalar_artefacto(nombre, artefacto, desde, env), ensure_ascii=False), flush=True)
        except ErrorInstalacion as exc:
            print(f"instalar_egoblur: {exc}", file=sys.stderr)
            codigo = max(codigo, exc.codigo)
        except OSError as exc:
            print(f"instalar_egoblur: error de escritura ({type(exc).__name__})", file=sys.stderr)
            codigo = max(codigo, 1)
    if codigo == 0 and args.env_archivo:
        modelos = directorio_modelos(env)
        valores = {
            "MODELOS_DIR": modelos.as_posix(),
            "NEURALMASK_EGOBLUR_ROSTRO_JIT": destino_de(PAR_HOMOLOGADO["rostro"], env).as_posix(),
            "NEURALMASK_EGOBLUR_PLACA_JIT": destino_de(PAR_HOMOLOGADO["placa"], env).as_posix(),
            "NEURALMASK_EGOBLUR_MANIFIESTO": (modelos / "MANIFIESTO.local.json").as_posix(),
            # Un CPU de escritorio tarda más de un minuto por foto con el runtime aislado.
            "NEURALMASK_EGOBLUR_TIMEOUT_MS": "120000",
        }
        if args.runtime_python:
            valores["EGOBLUR_RUNTIME_PYTHON"] = Path(args.runtime_python).as_posix()
        anadidas = completar_env(Path(args.env_archivo), valores)
        if anadidas:
            print(f"instalar_egoblur: añadidas a {Path(args.env_archivo).name}: {', '.join(anadidas)}",
                  file=sys.stderr)
    return codigo


if __name__ == "__main__":
    sys.exit(main())
