"""`python -m qtpillo_mcp`: arranca el servidor en el transporte de `QTPILLO_MCP_TRANSPORTE`.

- `stdio` (defecto): protocolo por stdin/stdout, logs por stderr; la identidad es `QTPILLO_MCP_API_KEY`.
- `http`: uvicorn en `QTPILLO_MCP_HOST:QTPILLO_MCP_PORT`, `POST QTPILLO_MCP_PATH` y `GET /salud`; publicar solo detrás
  de un proxy TLS 1.2+. `X-Forwarded-For` solo se acepta de los proxies de `FORWARDED_ALLOW_IPS` (por defecto la red
  overlay de Traefik en Dokploy, `10.0.1.0/24`): así la IP de auditoría y del límite por IP es la del cliente y no
  la del proxy, y nadie fuera de esa red puede falsearla.

Salida 2 = configuración inválida (el mensaje nombra la variable); 3 = la api key de stdio no autentica.
"""

from __future__ import annotations

import sys

from qtpillo_adaptadores.configuracion import ErrorConfiguracion
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.composicion import crear_app_desde_entorno, crear_servidor_desde_entorno


def main() -> int:
    try:
        config, adaptadores, servidor = crear_servidor_desde_entorno()
    except ErrorConfiguracion as exc:
        print(f"configuracion invalida: {exc}", file=sys.stderr)
        return 2
    except ErrorDominio as exc:
        print(f"QTPILLO_MCP_API_KEY: {exc.code}", file=sys.stderr)
        return 3
    if config.transporte == "stdio":
        try:
            servidor.run(transport="stdio", show_banner=False)
        finally:
            cerrar = getattr(adaptadores.servicio, "cerrar", None)
            if callable(cerrar):
                cerrar()
        return 0
    import uvicorn

    uvicorn.run(
        crear_app_desde_entorno(config, adaptadores, servidor),
        host=config.host,
        port=config.port,
        log_level=config.log_level.lower(),
        proxy_headers=True,
        forwarded_allow_ips=list(config.proxies_confiables),
        server_header=False,
    )
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
