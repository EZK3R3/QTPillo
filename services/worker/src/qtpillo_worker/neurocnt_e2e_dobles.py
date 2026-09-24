"""Dobles congelados del recorrido E2E aislado de NeuroCNT (CA-neurocnt-e2e).

La decisión de IA y la fuente normativa se simulan con respuestas congeladas y
deterministas; el transporte (Storage y las tablas de fase) es real. El doble del
VLM resuelve cada derivada por el resolver real, exige que su sha256 coincida con
la huella congelada y recién entonces devuelve los hechos: la decisión es simulada,
el transporte no.

Nada de esto abre red: la fuente congelada persiste por el repositorio real y el
evaluador devuelve un payload fijo. Nunca se copia el texto de los fragmentos a
logs ni informes.
"""

from __future__ import annotations

import hashlib
import os
import signal
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any, Callable, Mapping

from qtpillo_worker.adaptadores.fuentes.consulta_normativa import ErrorConsultaNormativa
from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
    FragmentoConsulta,
)

from qtpillo_worker.neurocnt_e2e_fixture import FUENTE_URL_BASE

CATALOGO_VERSION = 1
PROVEEDOR_VERSION = "consulta-normativa-web.v1+arnes-e2e"

#: Cuatro hechos determinados con catálogo v1. Los soportes se construyen por
#: solicitud sobre la evidencia entregada (bbox normalizada y descripción).
HECHOS_VISUALES_CONGELADOS: tuple[dict[str, Any], ...] = (
    {"clave": "conductor.casco", "catalogo_version": CATALOGO_VERSION, "valor": "ausente",
     "indeterminado": False, "confianza": 0.9},
    {"clave": "vehiculo.tipo", "catalogo_version": CATALOGO_VERSION, "valor": "motocicleta",
     "indeterminado": False, "confianza": 0.8},
    {"clave": "vehiculo.posicion", "catalogo_version": CATALOGO_VERSION, "valor": "calzada",
     "indeterminado": False, "confianza": 0.8},
    {"clave": "calzada.bloqueada", "catalogo_version": CATALOGO_VERSION, "valor": False,
     "indeterminado": False, "confianza": 0.7},
)
SOPORTE_BBOX = [0.1, 0.1, 0.2, 0.2]
SOPORTE_DESCRIPCION = "region observada"

CODIGO_CANDIDATA = "C.24"
LITERAL_CANDIDATA = "e"
CONFIANZA_CANDIDATA = 0.8
EXPLICACION_CANDIDATA = "La conducta observada coincide con la fuente citada."

#: Envelope congelado del evaluador cuando hay candidata; la candidata se compone
#: por solicitud citando los identificadores entregados.
RESULTADO_CON_CANDIDATAS: dict[str, Any] = {
    "schema_version": "neurocnt_resultado_normativo.v1",
    "estado": "con_candidatas",
    "candidatas": [],
    "omisiones": [],
}
RESULTADO_SIN_COINCIDENCIAS: dict[str, Any] = {
    "schema_version": "neurocnt_resultado_normativo.v1",
    "estado": "sin_coincidencias",
    "candidatas": [],
    "omisiones": [],
}

#: Fragmento congelado de la fuente simulada. La URL cuelga del `url_base` de la
#: fuente para pasar el alcance de ruta del núcleo y de la base.
FRAGMENTO_CONGELADO: dict[str, Any] = {
    "texto": "El articulo C.24 exige el uso del casco protector al conducir motocicleta.",
    "url": f"{FUENTE_URL_BASE}/casco",
    "titulo": "Norma de prueba del arnes E2E",
    "referencia": "Res. 3027/2010 art. 1 lit. C.24(e)",
    "puntaje": 0.9,
}


class ErrorHuellaCongelada(RuntimeError):
    """Los bytes resueltos no coinciden con la huella congelada del VLM."""

    codigo = "neurocnt_e2e_huella_inconsistente"

    def __init__(self) -> None:
        super().__init__(self.codigo)


def _ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class VLMCongelado:
    """Doble del proveedor visual: resuelve por el resolver real y verifica la huella."""

    def __init__(
        self,
        resolver_derivada: Callable[[str], bytes],
        huella_esperada: str,
        *,
        habilitado: bool = True,
    ) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._resolver = resolver_derivada
        self._huella = huella_esperada
        self.llamadas = 0

    def observar(self, solicitud: Mapping[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        evidencias = list(solicitud.get("evidencias") or [])
        for evidencia in evidencias:
            datos = self._resolver(str(evidencia["evidencia_id"]))
            if not isinstance(datos, bytes) or hashlib.sha256(datos).hexdigest() != self._huella:
                raise ErrorHuellaCongelada()
        if not evidencias:
            raise ErrorHuellaCongelada()
        evidencia_id = str(evidencias[0]["evidencia_id"])
        soporte = {
            "evidencia_id": evidencia_id,
            "bbox": list(SOPORTE_BBOX),
            "descripcion": SOPORTE_DESCRIPCION,
        }
        return {
            "schema_version": "neurocnt_hechos_visuales.v1",
            "hechos": [{**dict(hecho), "soportes": [dict(soporte)]}
                       for hecho in HECHOS_VISUALES_CONGELADOS],
        }


class EvaluadorCongelado:
    """Doble del evaluador: candidata fundamentada o vacío válido, según el estado."""

    def __init__(self, estado: str = "con_candidatas", *, habilitado: bool = True) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._estado = estado
        self.llamadas = 0

    def evaluar(self, solicitud: Mapping[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        if self._estado == "sin_coincidencias":
            return dict(RESULTADO_SIN_COINCIDENCIAS)
        hechos = list((solicitud.get("caso") or {}).get("hechos") or [])
        consultas = list(solicitud.get("consultas") or [])
        determinados = [hecho for hecho in hechos if not hecho.get("indeterminado")]
        soportes = [
            {"consulta_id": consulta["consulta_id"], "resultado_orden": resultado["orden"]}
            for consulta in consultas for resultado in (consulta.get("resultados") or [])
        ]
        if not determinados or not soportes:
            return dict(RESULTADO_SIN_COINCIDENCIAS)
        return {
            **RESULTADO_CON_CANDIDATAS,
            "candidatas": [{
                "codigo": CODIGO_CANDIDATA,
                "literal": LITERAL_CANDIDATA,
                "confianza": CONFIANZA_CANDIDATA,
                "hechos_ids": [str(determinados[0]["hecho_id"])],
                "soportes_normativos": [dict(soportes[0])],
                "explicacion": EXPLICACION_CANDIDATA,
                "incertidumbres": [],
            }],
        }


def _abrir(repositorio: Any, solicitud: Mapping[str, Any]) -> str:
    return repositorio.abrir_consulta(
        ejecucion_id=str(solicitud["ejecucion_id"]),
        fuente_id=str(solicitud["fuente_id"]),
        entrada_canonica=dict(solicitud),
        terminos_busqueda="casco",
        url_solicitada=f"{FUENTE_URL_BASE}/busqueda",
        proveedor_version=PROVEEDOR_VERSION,
    )


class FuenteCongelada:
    """Fuente normativa simulada: abre y cierra la consulta por el repositorio real."""

    def __init__(self, repositorio: Any) -> None:
        self._repositorio = repositorio

    def consultar(self, solicitud: Mapping[str, Any]) -> dict[str, Any]:
        consulta_id = _abrir(self._repositorio, solicitud)
        fragmento = FragmentoConsulta(
            orden=1,
            url_final=FRAGMENTO_CONGELADO["url"],
            titulo=FRAGMENTO_CONGELADO["titulo"],
            referencia_detectada=FRAGMENTO_CONGELADO["referencia"],
            fragmento_snapshot=FRAGMENTO_CONGELADO["texto"],
            hash_fragmento=hashlib.sha256(
                FRAGMENTO_CONGELADO["texto"].encode("utf-8")
            ).hexdigest(),
            recuperado_en=_ahora_iso(),
            puntaje_recuperacion=FRAGMENTO_CONGELADO["puntaje"],
        )
        self._repositorio.cerrar_consulta(
            consulta_id, estado="completada", error_codigo=None, fragmentos=(fragmento,)
        )
        return {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{
                "consulta_id": consulta_id,
                "fuente_id": str(solicitud["fuente_id"]),
                "estado": "completada",
                "resultados": [{
                    "orden": fragmento.orden,
                    "url_final": fragmento.url_final,
                    "titulo": fragmento.titulo,
                    "referencia_detectada": fragmento.referencia_detectada,
                    "fragmento_snapshot": fragmento.fragmento_snapshot,
                    "hash_fragmento": fragmento.hash_fragmento,
                    "recuperado_en": fragmento.recuperado_en,
                    "puntaje_recuperacion": fragmento.puntaje_recuperacion,
                }],
            }],
        }


class FuenteCaida:
    """Fuente caída: abre la consulta y falla con un transitorio de conectividad."""

    def __init__(self, repositorio: Any) -> None:
        self._repositorio = repositorio

    def consultar(self, solicitud: Mapping[str, Any]) -> dict[str, Any]:
        _abrir(self._repositorio, solicitud)
        raise ErrorConsultaNormativa("conectividad", "red", True)


class FuenteQueMuere:
    """Fuente que muere: abre la consulta y mata el proceso con SIGKILL."""

    def __init__(self, repositorio: Any) -> None:
        self._repositorio = repositorio

    def consultar(self, solicitud: Mapping[str, Any]) -> dict[str, Any]:
        _abrir(self._repositorio, solicitud)
        os.kill(os.getpid(), signal.SIGKILL)
        raise AssertionError("inalcanzable")


__all__ = [
    "CATALOGO_VERSION",
    "CODIGO_CANDIDATA",
    "CONFIANZA_CANDIDATA",
    "EXPLICACION_CANDIDATA",
    "EvaluadorCongelado",
    "FRAGMENTO_CONGELADO",
    "FuenteCaida",
    "FuenteCongelada",
    "FuenteQueMuere",
    "HECHOS_VISUALES_CONGELADOS",
    "LITERAL_CANDIDATA",
    "PROVEEDOR_VERSION",
    "RESULTADO_CON_CANDIDATAS",
    "RESULTADO_SIN_COINCIDENCIAS",
    "SOPORTE_BBOX",
    "SOPORTE_DESCRIPCION",
    "VLMCongelado",
]
