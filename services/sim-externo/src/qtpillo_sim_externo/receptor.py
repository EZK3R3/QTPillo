"""Receptor local: la «bandeja» de lo que SSDD/Dei recibió en cada paso. QTPillo no emite webhooks.

`python -m qtpillo_sim_externo.receptor [--puerto 8765]` sirve en `127.0.0.1` (nunca en otra interfaz):
- `POST /recibir` guarda en memoria el JSON recibido (≤ 64 kB, objeto JSON) y responde 202.
- `GET /recibido` devuelve la lista en orden de llegada.

El simulador, con `--receptor http://127.0.0.1:8765`, envía ahí el `ResultadoPaso` de cada paso (sin claves, JWT ni
datos personales). `ReceptorLocal` es el mismo servidor como gestor de contexto, para pruebas.
"""

from __future__ import annotations

import argparse
import json
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Self

import httpx

from qtpillo_sim_externo.configuracion import ErrorConfiguracion, es_loopback, validar_url

HOST = "127.0.0.1"
PUERTO_POR_DEFECTO = 8765
MAX_BYTES = 64 * 1024
MAX_MENSAJES = 1000


class _Manejador(BaseHTTPRequestHandler):
    server: _Servidor

    def log_message(self, formato: str, *args: Any) -> None:  # sin eco de peticiones en consola
        return

    def _json(self, estado: int, cuerpo: Any) -> None:
        datos = json.dumps(cuerpo, ensure_ascii=False).encode("utf-8")
        self.send_response(estado)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(datos)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(datos)

    def do_GET(self) -> None:
        if self.path.rstrip("/") != "/recibido":
            self._json(404, {"code": "ruta_inexistente"})
            return
        with self.server.candado:
            self._json(200, list(self.server.recibidos))

    def do_POST(self) -> None:
        try:
            longitud = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            longitud = -1
        if self.path.rstrip("/") != "/recibir" or not 0 < longitud <= MAX_BYTES:
            # Se descarta el cuerpo (con tope) para que el cliente reciba la respuesta y no un reinicio de la conexión.
            if longitud > 0:
                self.rfile.read(min(longitud, 16 * MAX_BYTES))
            self.close_connection = True
            if self.path.rstrip("/") != "/recibir":
                self._json(404, {"code": "ruta_inexistente"})
            else:
                self._json(413, {"code": "cuerpo_invalido"})
            return
        try:
            cuerpo = json.loads(self.rfile.read(longitud))
        except ValueError:
            self._json(400, {"code": "cuerpo_invalido"})
            return
        if not isinstance(cuerpo, dict):
            self._json(400, {"code": "cuerpo_invalido"})
            return
        with self.server.candado:
            if len(self.server.recibidos) >= MAX_MENSAJES:
                self._json(507, {"code": "bandeja_llena"})
                return
            self.server.recibidos.append(cuerpo)
        self._json(202, {"recibido": True})


class _Servidor(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, puerto: int) -> None:
        super().__init__((HOST, puerto), _Manejador)
        self.recibidos: list[dict[str, Any]] = []
        self.candado = threading.Lock()


class ReceptorLocal:
    """Receptor en un hilo: `with ReceptorLocal() as receptor: receptor.url`, `receptor.recibidos`."""

    def __init__(self, puerto: int = 0) -> None:
        self._servidor = _Servidor(puerto)
        self._hilo = threading.Thread(target=self._servidor.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        return f"http://{HOST}:{self._servidor.server_address[1]}"

    @property
    def recibidos(self) -> list[dict[str, Any]]:
        with self._servidor.candado:
            return list(self._servidor.recibidos)

    def __enter__(self) -> Self:
        self._hilo.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._servidor.shutdown()
        self._servidor.server_close()


def validar_receptor(url: str) -> str:
    """El receptor solo puede ser loopback por `http://`: es una bandeja local, no un destino externo."""
    valor = validar_url(url, "--receptor")
    host = httpx.URL(valor).host
    if not es_loopback(host) or not valor.startswith("http://"):
        raise ErrorConfiguracion("--receptor: solo http://127.0.0.1:<puerto> (bandeja local)")
    return valor


class EnvioReceptor:
    """Envía cada resultado a `{url}/recibir`; un fallo del receptor no cambia el resultado del escenario."""

    def __init__(self, url: str, transporte: httpx.BaseTransport | None = None) -> None:
        self.url = validar_receptor(url)
        self._http = httpx.Client(timeout=5.0, transport=transporte, verify=ssl.create_default_context())
        self.fallos = 0

    def enviar(self, mensaje: dict[str, Any]) -> None:
        try:
            self._http.post(f"{self.url}/recibir", json=mensaje).raise_for_status()
        except httpx.HTTPError:
            self.fallos += 1

    def cerrar(self) -> None:
        self._http.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m qtpillo_sim_externo.receptor", description=__doc__.splitlines()[0])
    parser.add_argument("--puerto", type=int, default=PUERTO_POR_DEFECTO)
    args = parser.parse_args(argv)
    servidor = _Servidor(args.puerto)
    print(f"receptor en http://{HOST}:{servidor.server_address[1]} (POST /recibir, GET /recibido); Ctrl+C para salir")
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        servidor.server_close()
    return 0


__all__ = ["EnvioReceptor", "ReceptorLocal", "main", "validar_receptor"]


if __name__ == "__main__":
    raise SystemExit(main())

