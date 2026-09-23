"""Clave Ed25519 de firma de expedientes (§6.1): generar fuera del repositorio, mostrar la pública y registrarla en la base.

    python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py generar --salida <ruta fuera del repo>
    python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py publica --privada <ruta>
    python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py registrar --privada <ruta> --nombre <n> [--reemplaza-id <uuid>]

`registrar` inicia sesión de administrador con `QTPILLO_ADMIN_EMAIL`/`QTPILLO_ADMIN_PASSWORD` del entorno
(`POST /auth/v1/token?grant_type=password`, [No verificado: forma de GoTrue]) y llama a `rpc/registrar_clave_firma`
con ese JWT. Nunca imprime la clave privada, la contraseña ni el token. La huella impresa es la que la API usa para
localizar la fila vigente de `claves_firma`.
"""

from __future__ import annotations

import argparse
import json
import os
import stat
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from uuid import UUID

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from qtpillo_adaptadores.firma import cargar_privada, huella_de_publica, publica_base64  # noqa: E402
from qtpillo_adaptadores.configuracion import ErrorConfiguracion, validar_refs, validar_url_supabase  # noqa: E402

RAIZ_REPO = Path(__file__).resolve().parents[5]
TIMEOUT = 15.0


class ErrorHerramienta(RuntimeError):
    """Fallo de uso; el mensaje nunca contiene secretos."""


def dentro_de_un_repositorio(ruta: Path) -> bool:
    destino = ruta.resolve()
    if destino == RAIZ_REPO or RAIZ_REPO in destino.parents:
        return True
    return any((padre / ".git").exists() for padre in (destino, *destino.parents))


def generar(salida: Path) -> dict[str, str]:
    if dentro_de_un_repositorio(salida):
        raise ErrorHerramienta("la clave privada no puede guardarse dentro de un repositorio")
    if salida.exists():
        raise ErrorHerramienta("la ruta de salida ya existe; no se sobrescribe una clave")
    salida.parent.mkdir(parents=True, exist_ok=True)
    privada = Ed25519PrivateKey.generate()
    pem = privada.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    descriptor = os.open(salida, os.O_WRONLY | os.O_CREAT | os.O_EXCL, stat.S_IRUSR | stat.S_IWUSR)
    with os.fdopen(descriptor, "wb") as archivo:
        archivo.write(pem)
    try:
        os.chmod(salida, stat.S_IRUSR | stat.S_IWUSR)
    except OSError:
        pass
    return publica(salida)


def publica(privada_ruta: Path) -> dict[str, str]:
    privada = cargar_privada(Path(privada_ruta).read_bytes())
    return {"clave_publica": publica_base64(privada.public_key()), "huella": huella_de_publica(privada.public_key())}


def _cuerpo(respuesta: httpx.Response) -> object:
    try:
        return respuesta.json()
    except ValueError:
        return None


def registrar(
    privada_ruta: Path,
    nombre: str,
    reemplaza_id: UUID | None,
    *,
    entorno: Mapping[str, str],
    transporte: httpx.BaseTransport | None = None,
) -> dict[str, str]:
    datos = publica(privada_ruta)
    refs = validar_refs(entorno.get("QTPILLO_SUPABASE_REFS_PERMITIDOS"))
    url = validar_url_supabase((entorno.get("SUPABASE_URL") or "").strip(), refs)
    anon = (entorno.get("SUPABASE_ANON_KEY") or "").strip()
    email = (entorno.get("QTPILLO_ADMIN_EMAIL") or "").strip()
    password = entorno.get("QTPILLO_ADMIN_PASSWORD") or ""
    if not anon or not email or not password:
        raise ErrorHerramienta("faltan SUPABASE_ANON_KEY, QTPILLO_ADMIN_EMAIL o QTPILLO_ADMIN_PASSWORD en el entorno")
    if not 3 <= len(nombre.strip()) <= 80:
        raise ErrorHerramienta("--nombre: de 3 a 80 caracteres")

    with httpx.Client(timeout=TIMEOUT, transport=transporte) as cliente:
        sesion = cliente.post(
            f"{url}/auth/v1/token",
            params={"grant_type": "password"},
            json={"email": email, "password": password},
            headers={"apikey": anon, "Content-Type": "application/json"},
        )
        token = (_cuerpo(sesion) or {}).get("access_token") if sesion.status_code == 200 and isinstance(_cuerpo(sesion), dict) else None
        if not isinstance(token, str) or not token:
            raise ErrorHerramienta(f"inicio de sesion del administrador rechazado (HTTP {sesion.status_code})")
        argumentos: dict[str, object] = {"p_nombre": nombre.strip(), "p_clave_publica": datos["clave_publica"]}
        if reemplaza_id is not None:
            argumentos["p_reemplaza_id"] = str(reemplaza_id)
        registro = cliente.post(
            f"{url}/rest/v1/rpc/registrar_clave_firma",
            json=argumentos,
            headers={"apikey": anon, "Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
    resultado = _cuerpo(registro)
    if registro.status_code >= 400:
        code = resultado.get("code") if isinstance(resultado, dict) else None
        mensaje = str(resultado.get("message", "")) if isinstance(resultado, dict) else ""
        prefijo = mensaje.split(":", 1)[0] if ":" in mensaje else "error"
        raise ErrorHerramienta(f"registrar_clave_firma rechazado (HTTP {registro.status_code}, {code or 'sin codigo'}: {prefijo})")
    try:
        clave_id = str(UUID(str(resultado)))
    except (ValueError, TypeError) as exc:
        raise ErrorHerramienta("registrar_clave_firma no devolvio un uuid") from exc
    return {"clave_firma_id": clave_id, "huella": datos["huella"], "nombre": nombre.strip()}


def construir_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="claves", description="Clave Ed25519 de firma de expedientes de QTPillo")
    sub = parser.add_subparsers(dest="comando", required=True)
    g = sub.add_parser("generar", help="genera un par Ed25519 (PEM PKCS#8) fuera del repositorio")
    g.add_argument("--salida", type=Path, required=True)
    p = sub.add_parser("publica", help="muestra la clave publica (base64) y su huella sha256")
    p.add_argument("--privada", type=Path, required=True)
    r = sub.add_parser("registrar", help="registra la clave publica con la sesion del administrador")
    r.add_argument("--privada", type=Path, required=True)
    r.add_argument("--nombre", required=True)
    r.add_argument("--reemplaza-id", type=UUID, default=None)
    return parser


def main(argv: Sequence[str] | None = None, *, entorno: Mapping[str, str] | None = None, transporte: httpx.BaseTransport | None = None) -> int:
    args = construir_parser().parse_args(argv)
    env = os.environ if entorno is None else entorno
    try:
        if args.comando == "generar":
            salida = generar(args.salida)
        elif args.comando == "publica":
            salida = publica(args.privada)
        else:
            salida = registrar(args.privada, args.nombre, args.reemplaza_id, entorno=env, transporte=transporte)
    except (ErrorHerramienta, ErrorConfiguracion, OSError, ValueError, httpx.HTTPError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(salida, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

__all__ = ["ErrorHerramienta", "RAIZ_REPO", "dentro_de_un_repositorio", "generar", "main", "publica", "registrar"]
