"""Dobles y entorno compartidos de la operación durable NeuroCNT (sin red, sin base, sin credenciales).

Módulo de apoyo, no de pruebas: lo importan las suites de operación, casos de referencia y relato. La
carpeta de pruebas está en `sys.path` (conftest), así que la importación funciona también con
`--import-mode=importlib`.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any
from types import SimpleNamespace

from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTMemoria
from qtpillo_worker.config import ConfiguracionNeuroCNT
from qtpillo_worker.orquestacion.neurocnt import (
    CLAVE_IDEMPOTENCIA,
    ResultadoOperacion,
    construir_dependencias_neurocnt,
    procesar_ejecucion_neurocnt,
)

ANALISIS = "20000000-0000-4000-8000-000000000001"
REPORTE = "20000000-0000-4000-8000-000000000002"
EVIDENCIA = "20000000-0000-4000-8000-000000000003"
FUENTE = "20000000-0000-4000-8000-000000000004"
MODELO_VLM = "20000000-0000-4000-8000-000000000005"
MODELO_EVALUADOR = "20000000-0000-4000-8000-000000000006"
FRAGMENTO = "El articulo C.24 exige el uso del casco protector."
FUENTE_DOMINIO = "normativa.pruebas.test"
FUENTE_URL = f"https://{FUENTE_DOMINIO}/ley"
CLAVE_VLM = "neurocnt-vlm-innti-dev"
CLAVE_EVALUADOR = "neurocnt-evaluador-innti-dev"
PROMPT_VLM = "neurocnt-percepcion.v2"
PROMPT_EVALUADOR = "neurocnt-evaluacion.v2"



class _VLM:
    def __init__(self, *, salida: dict[str, Any] | None = None,
                 error: BaseException | None = None, habilitado: bool = True) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._salida = salida
        self._error = error
        self.llamadas = 0

    def observar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        if self._error is not None:
            raise self._error
        assert self._salida is not None
        return dict(self._salida)


class _Evaluador:
    def __init__(self, *, salida: dict[str, Any] | None = None,
                 error: BaseException | None = None, habilitado: bool = True,
                 funcion: Any = None) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._salida = salida
        self._error = error
        self._funcion = funcion
        self.llamadas = 0

    def evaluar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        if self._error is not None:
            raise self._error
        if self._funcion is not None:
            return self._funcion(solicitud)
        assert self._salida is not None
        return dict(self._salida)


class _Consulta:
    def __init__(self, repositorio: RepositorioNeuroCNTMemoria, *, estado: str = "completada",
                 error: BaseException | None = None) -> None:
        self._repositorio = repositorio
        self._estado = estado
        self._error = error
        self.llamadas = 0

    def consultar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        if self._error is not None:
            raise self._error
        resultados = []
        if self._estado == "completada":
            resultados = [{
                "orden": 1, "url_final": f"{FUENTE_URL}/casco", "titulo": "Norma",
                "referencia_detectada": "Ley 769/2002", "fragmento_snapshot": FRAGMENTO,
                "hash_fragmento": hashlib.sha256(FRAGMENTO.encode()).hexdigest(),
                "recuperado_en": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "puntaje_recuperacion": 0.9,
            }]
        consulta_id = self._repositorio.sembrar_consulta(
            ejecucion_id=str(solicitud["ejecucion_id"]),
            fuente_id=str(solicitud["fuente_id"]), estado=self._estado,
            resultados=resultados,
        )
        return {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{"consulta_id": consulta_id,
                           "fuente_id": str(solicitud["fuente_id"]),
                           "estado": self._estado, "resultados": resultados}],
        }


def _hechos_vlm(evidencia_id: str) -> dict[str, Any]:
    soporte = {"evidencia_id": evidencia_id, "bbox": [0.1, 0.1, 0.2, 0.2],
               "descripcion": "region"}
    return {
        "schema_version": "neurocnt_hechos_visuales.v1",
        "hechos": [
            {"clave": "conductor.casco", "catalogo_version": 1, "valor": "ausente",
             "indeterminado": False, "confianza": 0.9, "soportes": [dict(soporte)]},
            {"clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "motocicleta",
             "indeterminado": False, "confianza": 0.8, "soportes": [dict(soporte)]},
            {"clave": "vehiculo.posicion", "catalogo_version": 1, "valor": "calzada",
             "indeterminado": False, "confianza": 0.8, "soportes": [dict(soporte)]},
            {"clave": "calzada.bloqueada", "catalogo_version": 1, "valor": False,
             "indeterminado": False, "confianza": 0.7, "soportes": [dict(soporte)]},
        ],
    }


def _catalogo_visual() -> list[dict[str, Any]]:
    return [
        {"clave": "conductor.casco", "version": 1, "tipo_valor": "texto",
         "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico",
         "requiere_soporte_visual": True},
        {"clave": "vehiculo.tipo", "version": 1, "tipo_valor": "texto",
         "valores_permitidos": ["motocicleta", "automovil", "camion", "bus",
                                "bicicleta", "otro"],
         "cardinalidad": "unico", "requiere_soporte_visual": True},
        {"clave": "vehiculo.posicion", "version": 1, "tipo_valor": "texto",
         "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"],
         "cardinalidad": "unico", "requiere_soporte_visual": True},
        {"clave": "calzada.bloqueada", "version": 1, "tipo_valor": "booleano",
         "valores_permitidos": [True, False], "cardinalidad": "unico",
         "requiere_soporte_visual": True},
        {"clave": "personas.cantidad", "version": 1, "tipo_valor": "numero",
         "valores_permitidos": None, "cardinalidad": "unico",
         "requiere_soporte_visual": True},
    ]


def _entorno(**opciones: Any) -> dict[str, Any]:
    """Repositorio sembrado, dobles y configuración para un ciclo de la operación."""
    repo = RepositorioNeuroCNTMemoria()
    repo.sembrar_modelo(CLAVE_VLM, tipo="vlm", prompt_version=PROMPT_VLM)
    repo.sembrar_modelo(CLAVE_EVALUADOR, tipo="llm", prompt_version=PROMPT_EVALUADOR)
    repo.sembrar_catalogo_percepcion(_catalogo_visual())
    if opciones.get("catalogo", True):
        repo.sembrar_catalogo_habilitado([{"codigo": "C.24", "literal": None},
                                          {"codigo": "C.24", "literal": "e"}])
    if opciones.get("fuentes", True):
        repo.sembrar_fuentes([{
            "id": FUENTE, "dominio": FUENTE_DOMINIO, "url_base": FUENTE_URL,
            "activa": True, "verificada": True, "simulada": True,
            "jurisdiccion": None, "referencia_oficial": "Referencia",
        }])
    if opciones.get("evidencia", True):
        repo.sembrar_evidencias([{
            "evidencia_id": EVIDENCIA, "reporte_id": REPORTE, "tipo": "redactada",
            "orden": 1, "mime": "image/jpeg", "bytes": 500, "ancho_px": 100, "alto_px": 100,
            "bucket": "evidencias-derivadas", "ruta_storage": "ruta/redactada.jpg",
            "transformacion_version": "redaccion-egoblur-gen2", "purgado_en": None,
            "integridad_verificada_en": "2026-09-23T00:00:00Z", "modelo_id": MODELO_VLM,
        }])
    repo.sembrar_vehiculo({
        "vehiculo_id": "20000000-0000-4000-8000-000000000007", "tipo": "motocicleta",
        "placa_confianza": 0.9, "digito_restriccion": 4,
    })
    repo.sembrar_contexto({
        "disponible": True, "ciudad_id": "11001",
        "fecha_hora_local": "2026-09-23T10:00:00.000000-05:00",
    })
    repo.registrar(
        analisis_id=ANALISIS, reporte_id=REPORTE,
        idempotency_key=CLAVE_IDEMPOTENCIA.format(analisis_id=ANALISIS, version=1),
        max_intentos=opciones.get("max_intentos", 3),
    )
    vlm = opciones.get("vlm") or _VLM(salida=_hechos_vlm(EVIDENCIA))
    evaluador = opciones.get("evaluador") or _Evaluador()
    consulta = opciones.get("consulta")
    if consulta is None:
        consulta = _Consulta(repo, estado=opciones.get("consulta_estado", "completada"),
                             error=opciones.get("consulta_error"))
    deps = construir_dependencias_neurocnt(
        repositorio=repo, vlm=vlm, evaluador=evaluador,
        consulta_proveedor=lambda _token: consulta,
        worker_id="worker-prueba", intervalo_latido_s=0,
    )
    return {
        "repo": repo, "vlm": vlm, "evaluador": evaluador, "consulta": consulta,
        "deps": deps, "eventos": [],
        "config": ConfiguracionNeuroCNT(
            habilitado_consulta=opciones.get("habilitado_consulta", True),
            incluir_simuladas=True, max_intentos=opciones.get("max_intentos", 3)),
    }


def _correr(entorno: dict[str, Any]) -> ResultadoOperacion:
    return procesar_ejecucion_neurocnt(
        entorno["deps"], config=entorno["config"], observador=entorno["eventos"].append)


def _evaluador_candidata() -> _Evaluador:
    return _Evaluador()


def _evaluador_con_candidata(solicitud: dict[str, Any]) -> dict[str, Any]:
    hechos = list((solicitud.get("caso") or {}).get("hechos") or [])
    consultas = list(solicitud.get("consultas") or [])
    determinados = [hecho for hecho in hechos if not hecho.get("indeterminado")]
    soportes = [
        {"consulta_id": consulta["consulta_id"], "resultado_orden": resultado["orden"]}
        for consulta in consultas for resultado in (consulta.get("resultados") or [])
    ]
    if not determinados or not soportes:
        return {"schema_version": "neurocnt_resultado_normativo.v1",
                "estado": "datos_insuficientes", "candidatas": [], "omisiones": []}
    return {
        "schema_version": "neurocnt_resultado_normativo.v1",
        "estado": "con_candidatas",
        "candidatas": [{
            "codigo": "C.24", "literal": "e", "confianza": 0.8,
            "hechos_ids": [determinados[0]["hecho_id"]],
            "soportes_normativos": [soportes[0]],
            "explicacion": "La conducta coincide con la fuente citada.",
            "incertidumbres": [],
        }],
        "omisiones": [],
    }
