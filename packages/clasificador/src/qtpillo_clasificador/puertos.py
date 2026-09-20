"""Puertos (`typing.Protocol`) de los tres proveedores que el worker inyecta.

El núcleo compone, invoca y valida; nunca instancia clientes concretos ni resuelve red. Los adaptadores
reales (VLM, consulta institucional y LLM) viven en `services/worker`. Cada puerto recibe el payload de su
solicitud ya validado y devuelve la respuesta cruda, que el núcleo valida antes de usarla.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Protocol


class ProveedorPercepcion(Protocol):
    """Observa las derivadas redactadas y devuelve un `neurocnt_hechos_visuales.v1` crudo."""

    def observar(self, solicitud: Mapping[str, Any]) -> Mapping[str, Any]: ...


class ProveedorConsultaNormativa(Protocol):
    """Consulta las fuentes institucionales habilitadas y devuelve un `neurocnt_resultado_consulta_normativa.v1`."""

    def consultar(self, solicitud: Mapping[str, Any]) -> Mapping[str, Any]: ...


class ProveedorEvaluacion(Protocol):
    """Relaciona hechos y fragmentos entregados y devuelve un `neurocnt_resultado_normativo.v1` crudo."""

    def evaluar(self, solicitud: Mapping[str, Any]) -> Mapping[str, Any]: ...


__all__ = ["ProveedorConsultaNormativa", "ProveedorEvaluacion", "ProveedorPercepcion"]
