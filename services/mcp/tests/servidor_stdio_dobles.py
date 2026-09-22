"""Servidor MCP real por stdio sobre dobles de los puertos (sin base ni red), para `test_revision_adversaria.py`.

Recorre el mismo camino que `python -m qtpillo_mcp` en stdio: `ConfiguracionMcp.desde_entorno` con
`QTPILLO_MCP_API_KEY`, `autenticar_cliente_stdio` (el cliente se fija una vez al arrancar), `crear_servidor` y
`servidor.run(transport="stdio")`. Las diferencias son los adaptadores (dobles de `dobles_dominio`) y dos variables
de prueba:

- `QTPILLO_TEST_SCOPES`: scopes del cliente que autentica la api key (coma; vacío = ninguno).
- `QTPILLO_TEST_AUDITORIA`: archivo donde cada fila de auditoría se escribe como una línea JSON.

Los logs (nivel DEBUG) salen por stderr, que la prueba redirige a un archivo para inspeccionarlos.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from dataclasses import asdict
from pathlib import Path

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parents[2]
for ruta in (RAIZ / "packages/dominio/tests", AQUI):
    if str(ruta) not in sys.path:
        sys.path.insert(0, str(ruta))

import apoyo_mcp as a  # noqa: E402
import dobles_dominio as d  # noqa: E402

from qtpillo_mcp.composicion import autenticar_cliente_stdio, crear_servidor  # noqa: E402
from qtpillo_mcp.configuracion import ConfiguracionMcp  # noqa: E402
from qtpillo_mcp.herramientas.comun import Adaptadores  # noqa: E402


class ServicioQueRegistra(d.RepositorioServicioFalso):
    """Doble del repositorio que además persiste cada fila de auditoría en `QTPILLO_TEST_AUDITORIA`."""

    def auditar(self, registro) -> None:  # noqa: ANN001
        super().auditar(registro)
        with open(os.environ["QTPILLO_TEST_AUDITORIA"], "a", encoding="utf-8") as destino:
            destino.write(json.dumps(asdict(registro), default=str, ensure_ascii=False) + "\n")


def main() -> None:
    logging.basicConfig(level=logging.DEBUG, stream=sys.stderr, format="%(levelname)s %(name)s %(message)s")
    scopes = [s for s in os.environ.get("QTPILLO_TEST_SCOPES", "").split(",") if s]
    servicio = ServicioQueRegistra(cliente=a.cliente_con(*scopes))
    servicio.expediente_int = a.fila_expediente()
    servicio.datos_estadisticas = a.datos_estadisticas()
    config = ConfiguracionMcp.desde_entorno(a.ENTORNO_MINIMO)
    adaptadores = Adaptadores(
        servicio=servicio, verificador_jwt=a.VerificadorJwtFalso(), reloj=d.RelojFijo(), huella=d.HuellaFalsa()
    )
    cliente = autenticar_cliente_stdio(config, adaptadores)
    crear_servidor(config, adaptadores, cliente_fijo=cliente).run(transport="stdio", show_banner=False)


if __name__ == "__main__":
    main()
