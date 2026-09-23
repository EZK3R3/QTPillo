"""Corrida controlada de la operación durable NeuroCNT: un ciclo, dos modos.

Sin opt-in sale con 3 y no carga configuración. `NEUROCNT_CORRIDA_FIXTURES=1`
corre un ciclo con repositorio en memoria y proveedores falsos (nunca abre red
real ni exige credenciales). `NEUROCNT_CORRIDA=1` corre un ciclo real con
configuración, base, Storage y adaptadores; precedencia real > fixtures. La
salida es JSON con códigos y conteos: sin prompt, fragmentos, respuesta cruda,
placa, PII ni credenciales.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from qtpillo_worker.adaptadores.fuentes.consulta_normativa import (
    ConsultaNormativaWeb,
    ErrorConsultaNormativa,
)
from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
    RepositorioConsultasPostgres,
)
from qtpillo_worker.adaptadores.inferencia.neurocnt_evaluador import (
    CLAVE_MODELO_NEUROCNT_EVALUADOR,
    PROMPT_VERSION_NEUROCNT_EVALUADOR,
)
from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import (
    CATALOGO_VERSION_NEUROCNT_VLM,
    CLAVE_MODELO_NEUROCNT_VLM,
    CLAVES_CATALOGO,
    PROMPT_VERSION_NEUROCNT_VLM,
)
from qtpillo_worker.adaptadores.persistencia.neurocnt import (
    PosesionPerdida,
    RepositorioNeuroCNTMemoria,
    RepositorioNeuroCNTPostgres,
)
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.adaptadores.storage import SupabaseStorage
from qtpillo_worker.config import (
    ConfiguracionInvalida,
    ConfiguracionNeuroCNT,
    cargar_configuracion,
    cargar_configuracion_neurocnt,
    cargar_configuracion_neurocnt_evaluador,
    cargar_configuracion_neurocnt_vlm,
)
from qtpillo_worker.orquestacion.neurocnt import (
    CLAVE_IDEMPOTENCIA,
    construir_dependencias_neurocnt,
    procesar_ejecucion_neurocnt,
)

_FUENTE_DOMINIO = "normativa.pruebas.test"
_FUENTE_URL = f"https://{_FUENTE_DOMINIO}/ley"
_FRAGMENTO = "El articulo C.24 exige el uso del casco protector."
_EVIDENCIA_ID = "10000000-0000-4000-8000-000000000001"
_ANALISIS_ID = "10000000-0000-4000-8000-000000000010"
_REPORTE_ID = "10000000-0000-4000-8000-000000000020"

_ACCIONES_OK = frozenset({"cola_vacia", "completada", "completada_con_omisiones"})
_ACCIONES_DEPENDENCIA = frozenset({"fallida_reintentable", "posesion_perdida"})


def _ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _catalogo_percepcion() -> list[dict[str, Any]]:
    valores = {
        "conductor.casco": ("texto", ["presente", "ausente"]),
        "vehiculo.tipo": ("texto", ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"]),
        "vehiculo.posicion": ("texto", ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"]),
        "calzada.bloqueada": ("booleano", [True, False]),
        "personas.cantidad": ("numero", None),
    }
    return [
        {
            "clave": clave, "version": CATALOGO_VERSION_NEUROCNT_VLM, "tipo_valor": valores[clave][0],
            "valores_permitidos": valores[clave][1], "cardinalidad": "unico",
            "requiere_soporte_visual": True,
        }
        for clave in CLAVES_CATALOGO
    ]


class _VLMFalso:
    """Doble del proveedor visual: hechos determinados con soporte entregado."""

    def __init__(self, *, habilitado: bool = True, hechos: bool = True) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._hechos = hechos

    def observar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        if not self._hechos:
            return {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []}
        evidencia_id = str(solicitud["evidencias"][0]["evidencia_id"])
        soporte = {"evidencia_id": evidencia_id, "bbox": [0.1, 0.1, 0.2, 0.2],
                   "descripcion": "region observada"}
        return {
            "schema_version": "neurocnt_hechos_visuales.v1",
            "hechos": [
                {"clave": "conductor.casco", "catalogo_version": CATALOGO_VERSION_NEUROCNT_VLM,
                 "valor": "ausente", "indeterminado": False, "confianza": 0.9,
                 "soportes": [dict(soporte)]},
                {"clave": "vehiculo.tipo", "catalogo_version": CATALOGO_VERSION_NEUROCNT_VLM,
                 "valor": "motocicleta", "indeterminado": False, "confianza": 0.8,
                 "soportes": [dict(soporte)]},
                {"clave": "vehiculo.posicion", "catalogo_version": CATALOGO_VERSION_NEUROCNT_VLM,
                 "valor": "calzada", "indeterminado": False, "confianza": 0.8,
                 "soportes": [dict(soporte)]},
                {"clave": "calzada.bloqueada", "catalogo_version": CATALOGO_VERSION_NEUROCNT_VLM,
                 "valor": False, "indeterminado": False, "confianza": 0.7,
                 "soportes": [dict(soporte)]},
            ],
        }


class _EvaluadorFalso:
    """Doble del evaluador: una candidata fundamentada en la entrega exacta."""

    def __init__(self, *, habilitado: bool = True, candidata: bool = True) -> None:
        self.configuracion = SimpleNamespace(habilitado=habilitado)
        self._candidata = candidata

    def evaluar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        hechos = list((solicitud.get("caso") or {}).get("hechos") or [])
        consultas = list(solicitud.get("consultas") or [])
        determinados = [hecho for hecho in hechos if not hecho.get("indeterminado")]
        soportes = [
            {"consulta_id": consulta["consulta_id"], "resultado_orden": resultado["orden"]}
            for consulta in consultas for resultado in (consulta.get("resultados") or [])
        ]
        if not self._candidata or not determinados or not soportes:
            return {"schema_version": "neurocnt_resultado_normativo.v1",
                    "estado": "datos_insuficientes", "candidatas": [], "omisiones": []}
        return {
            "schema_version": "neurocnt_resultado_normativo.v1",
            "estado": "con_candidatas",
            "candidatas": [{
                "codigo": "C.24", "literal": "e", "confianza": 0.8,
                "hechos_ids": [determinados[0]["hecho_id"]],
                "soportes_normativos": [soportes[0]],
                "explicacion": "La conducta observada coincide con la fuente citada.",
                "incertidumbres": [],
            }],
            "omisiones": [],
        }


class _ConsultaFalsa:
    """Doble de la herramienta normativa: registra y cierra la consulta sin red."""

    def __init__(
        self, repositorio: RepositorioNeuroCNTMemoria, *, estado: str = "completada",
        transitorio: bool = False,
    ) -> None:
        self._repositorio = repositorio
        self._estado = estado
        self._transitorio = transitorio

    def consultar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        if self._transitorio:
            raise ErrorConsultaNormativa("conectividad", "red", True)
        resultados: list[dict[str, Any]] = []
        if self._estado == "completada":
            resultados.append({
                "orden": 1, "url_final": f"{_FUENTE_URL}/casco", "titulo": "Norma de prueba",
                "referencia_detectada": "Ley 769/2002",
                "fragmento_snapshot": _FRAGMENTO,
                "hash_fragmento": hashlib.sha256(_FRAGMENTO.encode("utf-8")).hexdigest(),
                "recuperado_en": _ahora_iso(), "puntaje_recuperacion": 0.9,
            })
        consulta_id = self._repositorio.sembrar_consulta(
            ejecucion_id=str(solicitud["ejecucion_id"]),
            fuente_id=str(solicitud["fuente_id"]),
            estado=self._estado, resultados=resultados,
        )
        return {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{
                "consulta_id": consulta_id, "fuente_id": str(solicitud["fuente_id"]),
                "estado": self._estado, "resultados": resultados,
            }],
        }


class _RepositorioSinPosesion:
    """Doble que pierde la posesión al cerrar la extracción (otro ejecutor recupera)."""

    def __init__(self, base: RepositorioNeuroCNTMemoria) -> None:
        self._base = base

    def __getattr__(self, nombre: str) -> Any:
        return getattr(self._base, nombre)

    def cerrar_extraccion(self, **_kwargs: Any) -> None:
        raise PosesionPerdida()


def _escenario(
    *,
    habilitado_consulta: bool = True,
    visual: bool = True,
    evaluacion: bool = True,
    catalogo: bool = True,
    fuentes: bool = True,
    evidencia: bool = True,
    consulta_estado: str = "completada",
    transitorio: bool = False,
    sin_posesion: bool = False,
) -> dict[str, Any]:
    repositorio = RepositorioNeuroCNTMemoria()
    repositorio.sembrar_modelo(
        CLAVE_MODELO_NEUROCNT_VLM, tipo="vlm", prompt_version=PROMPT_VERSION_NEUROCNT_VLM)
    repositorio.sembrar_modelo(
        CLAVE_MODELO_NEUROCNT_EVALUADOR, tipo="llm",
        prompt_version=PROMPT_VERSION_NEUROCNT_EVALUADOR)
    repositorio.sembrar_catalogo_percepcion(_catalogo_percepcion())
    if catalogo:
        repositorio.sembrar_catalogo_habilitado([
            {"codigo": "C.24", "literal": None}, {"codigo": "C.24", "literal": "e"},
        ])
    if fuentes:
        repositorio.sembrar_fuentes([{
            "id": "10000000-0000-4000-8000-000000000050", "dominio": _FUENTE_DOMINIO,
            "url_base": _FUENTE_URL, "activa": True, "verificada": True, "simulada": True,
            "jurisdiccion": None, "referencia_oficial": "Referencia de prueba",
        }])
    if evidencia:
        repositorio.sembrar_evidencias([{
            "evidencia_id": _EVIDENCIA_ID, "reporte_id": _REPORTE_ID, "tipo": "redactada",
            "orden": 1, "mime": "image/jpeg", "bytes": 500, "ancho_px": 100, "alto_px": 100,
            "bucket": "evidencias-derivadas", "ruta_storage": "ruta/redactada.jpg",
            "transformacion_version": "redaccion-egoblur-gen2", "purgado_en": None,
            "integridad_verificada_en": _ahora_iso(),
            "modelo_id": "10000000-0000-4000-8000-000000000060",
        }])
    repositorio.sembrar_vehiculo({
        "vehiculo_id": "10000000-0000-4000-8000-000000000070", "tipo": "motocicleta",
        "placa_confianza": 0.9, "digito_restriccion": 4,
    })
    repositorio.sembrar_contexto({
        "disponible": True, "ciudad_id": "11001",
        "fecha_hora_local": "2026-09-23T10:00:00.000000-05:00",
    })
    repositorio.registrar(
        analisis_id=_ANALISIS_ID, reporte_id=_REPORTE_ID,
        idempotency_key=CLAVE_IDEMPOTENCIA.format(analisis_id=_ANALISIS_ID, version=1),
    )
    base: Any = _RepositorioSinPosesion(repositorio) if sin_posesion else repositorio
    deps = construir_dependencias_neurocnt(
        repositorio=base,
        vlm=_VLMFalso(habilitado=visual),
        evaluador=_EvaluadorFalso(habilitado=evaluacion),
        consulta_proveedor=lambda _token: _ConsultaFalsa(
            repositorio, estado=consulta_estado, transitorio=transitorio),
        worker_id="cli-fixtures",
        intervalo_latido_s=0,
    )
    resultado = procesar_ejecucion_neurocnt(
        deps, config=ConfiguracionNeuroCNT(
            habilitado_consulta=habilitado_consulta, incluir_simuladas=True, max_intentos=3),
    )
    return {
        "accion": resultado.accion,
        "codigo": resultado.codigo,
        "omitidas": {omision["capacidad"]: omision["motivo"] for omision in resultado.omisiones},
        "fases": len(resultado.fases),
    }


def _casos() -> list[dict[str, Any]]:
    return [
        {
            "caso": "tres_fases_completas",
            "esperado": {"accion": "completada", "omitidas": {}},
            "obtenido": lambda: _escenario(),
        },
        {
            "caso": "frontera_deshabilitada",
            "esperado": {
                "accion": "completada_con_omisiones",
                "omitidas": {
                    "hechos_visuales": "frontera_deshabilitada",
                    "casco": "frontera_deshabilitada",
                    "estacionamiento": "frontera_deshabilitada",
                    "bloqueo_calzada": "frontera_deshabilitada",
                    "restriccion_por_placa": "frontera_deshabilitada",
                },
            },
            "obtenido": lambda: _escenario(
                habilitado_consulta=False, visual=False, evaluacion=False),
        },
        {
            "caso": "sin_fuentes",
            "esperado": {
                "accion": "completada_con_omisiones",
                "omitidas": {
                    "casco": "sin_fuentes_habilitadas",
                    "estacionamiento": "sin_fuentes_habilitadas",
                    "bloqueo_calzada": "sin_fuentes_habilitadas",
                    "restriccion_por_placa": "sin_fuentes_habilitadas",
                },
            },
            "obtenido": lambda: _escenario(fuentes=False),
        },
        {
            "caso": "sin_catalogo",
            "esperado": {
                "accion": "completada_con_omisiones",
                "omitidas": {
                    "casco": "sin_catalogo_habilitado",
                    "estacionamiento": "sin_catalogo_habilitado",
                    "bloqueo_calzada": "sin_catalogo_habilitado",
                    "restriccion_por_placa": "sin_catalogo_habilitado",
                },
            },
            "obtenido": lambda: _escenario(catalogo=False),
        },
        {
            "caso": "fallo_transitorio",
            "esperado": {"accion": "fallida_reintentable", "codigo": "conectividad"},
            "obtenido": lambda: _escenario(transitorio=True),
        },
        {
            "caso": "posesion_perdida",
            "esperado": {"accion": "posesion_perdida",
                         "codigo": "neurocnt_posesion_invalida"},
            "obtenido": lambda: _escenario(sin_posesion=True),
        },
    ]


def _correr_casos(casos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    resultados: list[dict[str, Any]] = []
    for caso in casos:
        obtenido = caso["obtenido"]()
        esperado = caso["esperado"]
        ok = all(obtenido.get(clave) == valor for clave, valor in esperado.items())
        resultados.append({"caso": caso["caso"], "esperado": esperado,
                           "obtenido": obtenido, "ok": ok})
    return resultados


def _modo_fixtures() -> int:
    try:
        resultados = _correr_casos(_casos())
    except Exception:  # noqa: BLE001
        print(json.dumps({
            "ok": False, "resultado": "defecto_integracion",
            "codigo": "neurocnt_corrida_fixtures_invalidas",
        }, separators=(",", ":")))
        return 2
    desviados = [resultado for resultado in resultados if not resultado["ok"]]
    print(json.dumps({
        "ok": not desviados,
        "resultado": "ok" if not desviados else "desvio",
        "casos": len(resultados),
        "desviados": len(desviados),
        "detalle": [
            {"caso": resultado["caso"], "esperado": resultado["esperado"],
             "obtenido": resultado["obtenido"]}
            for resultado in desviados
        ],
    }, separators=(",", ":")))
    return 0 if not desviados else 2


def _modo_real() -> int:
    try:
        config = cargar_configuracion()
        config_neurocnt = cargar_configuracion_neurocnt()
        config_vlm = cargar_configuracion_neurocnt_vlm()
        config_evaluador = cargar_configuracion_neurocnt_evaluador()
        postgres = PostgresWorker(config.database_url)
        storage = SupabaseStorage(config.supabase_url, config.service_role_key)
        from qtpillo_worker.adaptadores.persistencia.neurocnt import (
            RepositorioNeuroCNTPostgres,
        )
        from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import NeuroCNTVLMInntiDev
        from qtpillo_worker.adaptadores.inferencia.neurocnt_evaluador import (
            NeuroCNTEvaluadorInntiDev,
        )

        repositorio = RepositorioNeuroCNTPostgres(config.database_url, entorno=config.entorno)

        def resolver_derivada(evidencia_id: str) -> bytes:
            acceso = postgres.registrar_acceso(evidencia_id, "neurocnt")
            if not acceso:
                raise RuntimeError("acceso de derivada no autorizado")
            return storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"])

        deps = construir_dependencias_neurocnt(
            repositorio=repositorio,
            vlm=NeuroCNTVLMInntiDev(
                configuracion=config_vlm, resolver_derivada=resolver_derivada),
            evaluador=NeuroCNTEvaluadorInntiDev(configuracion=config_evaluador),
            consulta_proveedor=lambda token: ConsultaNormativaWeb(
                repositorio=RepositorioConsultasPostgres(
                    config.database_url, token=token, entorno=config.entorno),
                entorno=config.entorno,
            ),
            worker_id=config.worker_id,
            intervalo_latido_s=config.heartbeat_interval_s,
        )
        resultado = procesar_ejecucion_neurocnt(deps, config=config_neurocnt)
    except (ConfiguracionInvalida, ValueError, TypeError):
        print(json.dumps({
            "ok": False, "resultado": "defecto_integracion",
            "codigo": "neurocnt_corrida_configuracion_invalida",
        }, separators=(",", ":")))
        return 2
    except Exception:  # noqa: BLE001
        print(json.dumps({
            "ok": False, "resultado": "defecto_integracion",
            "codigo": "neurocnt_corrida_integracion_invalida",
        }, separators=(",", ":")))
        return 2
    salida = {
        "ok": resultado.accion in _ACCIONES_OK,
        "resultado": resultado.accion,
        "ejecucion_id": resultado.ejecucion_id,
        "intentos": resultado.intentos,
        "fases": [dict(fase) for fase in resultado.fases],
        "omitidas": [dict(omision) for omision in resultado.omisiones],
        "codigo": resultado.codigo,
    }
    print(json.dumps(salida, separators=(",", ":")))
    if resultado.accion in _ACCIONES_OK:
        return 0
    return 4 if resultado.accion in _ACCIONES_DEPENDENCIA else 2


def main(argv: list[str] | None = None) -> int:
    del argv
    if os.environ.get("NEUROCNT_CORRIDA", "0").strip() == "1":
        return _modo_real()
    if os.environ.get("NEUROCNT_CORRIDA_FIXTURES", "0").strip() == "1":
        return _modo_fixtures()
    print(json.dumps({
        "ok": False, "resultado": "no_habilitado",
        "codigo": "neurocnt_corrida_no_habilitada",
    }, separators=(",", ":")))
    return 3


if __name__ == "__main__":
    sys.exit(main())
