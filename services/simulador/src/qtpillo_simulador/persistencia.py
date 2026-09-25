"""Sentencias SQL del simulador, en el orden de `modelo-datos.md` §9.2.

Cada función ejecuta sobre la conexión abierta y NO confirma: `corridas` envuelve cada
fase en su transacción precedida de `latir_analisis_simulado`. Ningún número de scoring
vive aquí: todo sale del resultado de PixelGuard y del perfil. Los `on conflict do
nothing` hacen idempotente el reintento de una corrida a mitad de persistencia.

Supuestos [I] aislados: columnas de la fila VLM (`fila_clasificacion_vlm`), modelo de la
miniatura (= redacción; ver `derivadas.filas_derivadas`).
"""

from __future__ import annotations

import json
from typing import Any

from . import PIPELINE_VERSION
from .base import Conexion
from .esquemas import validar
from .perfil import PerfilSimulador

CODIGO_VLM_SIMULADO = "C.02"
CONFIANZA_VLM_SIMULADA = 0.5
RAZONAMIENTO_VLM_SIMULADO = "Clasificación simulada para desarrollo."
PROMPT_VERSION_SIMULADO = "simulador-v1"
GUARDRAILS_SIMULADOS = {"texto_en_imagen": False, "inyeccion_sospechosa": False,
                        "salida_truncada": False, "fuera_de_catalogo": False}
ORDEN_FASES = ("analisis_etapas", "contexto", "derivadas", "senales", "scores_evidencia",
               "scores", "clasificacion", "cierre")


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, ensure_ascii=False, separators=(",", ":"))


# --- cola -------------------------------------------------------------------------------

def tomar(base: Conexion, simulador_id: str) -> dict[str, Any] | None:
    fila = base.fila("select * from public.tomar_analisis_simulado(%s)", (simulador_id,))
    if fila is None:
        return None
    return {k: (str(v) if k.endswith("_id") and v is not None else v) for k, v in fila.items()}


def latir(base: Conexion, analisis_id: str) -> None:
    base.ejecutar("select public.latir_analisis_simulado(%s)", (analisis_id,))


def completar(base: Conexion, analisis_id: str) -> None:
    base.ejecutar("select public.completar_analisis_simulado(%s)", (analisis_id,))


def reintentar(base: Conexion, analisis_id: str, codigo: str, mensaje: str) -> None:
    base.ejecutar("select public.reintentar_analisis_simulado(%s, %s, %s)", (analisis_id, codigo, mensaje))


def marcar_incompleto(base: Conexion, analisis_id: str, codigo: str, mensaje: str) -> None:
    base.ejecutar("select public.marcar_analisis_incompleto_simulado(%s, %s, %s)", (analisis_id, codigo, mensaje))


# --- lecturas ---------------------------------------------------------------------------

def leer_perfil(base: Conexion, perfil_id: str) -> dict[str, Any] | None:
    fila = base.fila("select * from antifraude.perfil_por_id(%s)", (perfil_id,))
    return dict(fila) if fila else None


def leer_catalogo(base: Conexion) -> list[dict[str, Any]]:
    return base.filas(
        "select clave, familia::text as familia, etapa::text as etapa, ambito, tipo_valor, "
        "politica::text as politica, requiere_modelo, activa from antifraude.senales_catalogo"
    )


def leer_evidencias_originales(base: Conexion, reporte_id: str) -> list[dict[str, Any]]:
    """Solo identificadores y orden: nunca bytes, rutas ni `registrar_acceso_evidencia` (DA-34)."""
    filas = base.filas(
        "select id, orden from public.evidencias where reporte_id = %s and tipo = 'original' order by orden",
        (reporte_id,),
    )
    return [{"id": str(f["id"]), "orden": int(f["orden"])} for f in filas]


def leer_estado_analisis(base: Conexion, analisis_id: str) -> str | None:
    fila = base.fila("select estado::text as estado from public.analisis where id = %s", (analisis_id,))
    return None if fila is None else fila["estado"]


def leer_reporte(base: Conexion, reporte_id: str) -> dict[str, Any] | None:
    """`numero_expediente` existe desde la creación; None si la RLS del simulador ya no ve el reporte (tras el cierre)."""
    fila = base.fila(
        "select numero_expediente, estado::text as estado from public.reportes where id = %s", (reporte_id,)
    )
    return dict(fila) if fila else None


# --- fases ------------------------------------------------------------------------------

def insertar_etapas(base: Conexion, analisis_id: str, etapas: list[dict[str, Any]], perfil_sim: PerfilSimulador) -> int:
    for etapa in etapas:
        base.ejecutar(
            """
            insert into public.analisis_etapas
              (analisis_id, etapa, orden, estado, motivo_omision, senales_omitidas, modelo_id,
               iniciado_en, finalizado_en, error, metricas)
            values (%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s::jsonb)
            on conflict (analisis_id, etapa) do nothing
            """,
            (analisis_id, etapa["etapa"], etapa["orden"], etapa["estado"], etapa.get("motivo_omision"),
             _json(etapa.get("senales_omitidas", [])), perfil_sim.modelo_de_etapa(etapa["etapa"]),
             etapa.get("iniciado_en"), etapa.get("finalizado_en"), etapa.get("error"),
             _json(etapa.get("metricas", {}))),
        )
    return len(etapas)


def insertar_contexto(base: Conexion, reporte_id: str) -> None:
    base.ejecutar(
        """
        insert into public.contexto_reporte (reporte_id, origen_dato, fuentes, calculado_en, pipeline_version)
        values (%s, 'simulado', '[]'::jsonb, now(), %s)
        on conflict (reporte_id) do nothing
        """,
        (reporte_id, PIPELINE_VERSION),
    )


def insertar_derivadas(base: Conexion, reporte_id: str, filas: list[dict[str, Any]]) -> int:
    for fila in filas:
        base.ejecutar(
            """
            insert into public.evidencias
              (reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes, ancho_px, alto_px,
               sha256_servidor, derivada_de, modelo_id, regiones_redactadas)
            values (%s, %s, %s, 'evidencias-derivadas', %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            on conflict (ruta_storage) do nothing
            """,
            (reporte_id, fila["tipo"], fila["orden"], fila["ruta_storage"], fila["mime"], fila["tamano_bytes"],
             fila["ancho_px"], fila["alto_px"], fila["sha256"], fila["derivada_de"], fila["modelo_id"],
             _json(fila.get("regiones_redactadas", []))),
        )
    return len(filas)


def insertar_senales(base: Conexion, analisis_id: str, evidencias: list[dict[str, Any]]) -> int:
    n = 0
    for evidencia in evidencias:
        for senal in evidencia.get("senales", []) or []:
            base.ejecutar(
                """
                insert into antifraude.senales_antifraude
                  (analisis_id, evidencia_id, familia, clave, estado_evaluacion, motivo_omision, valor,
                   valor_bool, puntaje, confianza, peso_nominal, peso, umbral_aplicado, modelo_id,
                   evidencia_salida_id, explicacion, detalle)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                on conflict (analisis_id, evidencia_id, clave) do nothing
                """,
                (analisis_id, evidencia["evidencia_id"], senal["familia"], senal["clave"],
                 senal["estado_evaluacion"], senal.get("motivo_omision"), senal.get("valor"),
                 senal.get("valor_bool"), senal.get("puntaje"), senal.get("confianza"),
                 senal["peso_nominal"], senal["peso"], senal.get("umbral_aplicado"), senal.get("modelo_id"),
                 senal.get("evidencia_salida_id"), senal["explicacion"], _json(senal.get("detalle", {}))),
            )
            n += 1
    return n


def insertar_scores_evidencia(base: Conexion, analisis_id: str, evidencias: list[dict[str, Any]]) -> int:
    for ev in evidencias:
        base.ejecutar(
            """
            insert into antifraude.scores_evidencia
              (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
               vetos_aplicados, senales_evaluadas, senales_omitidas, confianza_media)
            values (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s::jsonb, %s)
            on conflict (analisis_id, evidencia_id) do nothing
            """,
            (analisis_id, ev["evidencia_id"], ev["score_bruto"], ev["score"], ev["decision_umbral"],
             ev.get("probabilidad_plagio"), _json(ev.get("vetos_aplicados", [])), ev["senales_evaluadas"],
             _json(ev.get("senales_omitidas", [])), ev.get("confianza_media")),
        )
    return len(evidencias)


def vetos_reporte(resultado: dict[str, Any]) -> list[dict[str, Any]]:
    """Unión de los vetos por evidencia, cada uno con la evidencia donde se disparó."""
    return [
        {"evidencia_id": ev["evidencia_id"], **veto}
        for ev in resultado["evidencias"]
        for veto in (ev.get("vetos_aplicados") or [])
    ]


def omitidas_reporte(resultado: dict[str, Any]) -> list[dict[str, Any]]:
    """Unión sin repetir (clave, motivo) de las señales omitidas en alguna evidencia."""
    vistas: dict[tuple[str, str], dict[str, Any]] = {}
    for ev in resultado["evidencias"]:
        for omitida in ev.get("senales_omitidas") or []:
            vistas.setdefault((omitida["clave"], omitida["motivo"]),
                              {"clave": omitida["clave"], "motivo": omitida["motivo"]})
    return sorted(vistas.values(), key=lambda o: (o["clave"], o["motivo"]))


CLAVES_SENAL_SCORE_CARD = (
    "clave", "familia", "estado_evaluacion", "motivo_omision", "valor", "valor_bool", "puntaje",
    "confianza", "peso_nominal", "peso", "contribucion", "penalizacion", "umbral_aplicado", "modelo_id",
    "explicacion", "evidencia_salida_id",
)


def construir_score_card(resultado: dict[str, Any], perfil_sim: PerfilSimulador) -> dict[str, Any]:
    """Snapshot `score_card.v3` del resultado, validado con el esquema canónico."""
    evidencias = []
    for orden, ev in enumerate(resultado["evidencias"], start=1):
        evidencias.append({
            "evidencia_id": ev["evidencia_id"], "orden": orden, "score": ev["score"],
            "score_bruto": ev["score_bruto"], "decision_umbral": ev["decision_umbral"],
            "probabilidad_plagio": ev.get("probabilidad_plagio"),
            "senales_evaluadas": ev["senales_evaluadas"], "confianza_media": ev.get("confianza_media"),
            "senales": [{k: s.get(k) for k in CLAVES_SENAL_SCORE_CARD} for s in ev["senales"]],
            "vetos": list(ev.get("vetos_aplicados") or []),
            "omitidas": list(ev.get("senales_omitidas") or []),
        })
    perfil = perfil_sim.perfil
    score_card = {
        "version": 3, "score": resultado["score"], "score_bruto": resultado["score_bruto"],
        "decision_umbral": resultado["decision_umbral"],
        "umbral_bajo": float(perfil.umbral_bajo), "umbral_alto": float(perfil.umbral_alto),
        "perfil_id": perfil_sim.perfil_id, "perfil_clave": perfil_sim.clave, "calibrado": perfil_sim.calibrado,
        "probabilidad_plagio": resultado.get("probabilidad_plagio"),
        "probabilidad_fraude": resultado.get("probabilidad_fraude"),
        "revision_sugerida": resultado["revision_sugerida"],
        "evidencia_determinante_id": resultado.get("evidencia_determinante_id"),
        "evidencias": evidencias, "agregacion": dict(resultado["agregacion"]),
        "vetos": vetos_reporte(resultado), "omitidas": omitidas_reporte(resultado),
        "senales_evaluadas": sum(e["senales_evaluadas"] for e in evidencias),
        "senales_catalogo": perfil_sim.senales_catalogo_activas,
    }
    validar(score_card, "score_card.v3")
    return score_card


def insertar_score(base: Conexion, analisis_id: str, reporte_id: str, perfil_sim: PerfilSimulador,
                   resultado: dict[str, Any]) -> dict[str, Any]:
    score_card = construir_score_card(resultado, perfil_sim)
    perfil = perfil_sim.perfil
    base.ejecutar(
        """
        insert into antifraude.scores
          (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
           decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
           probabilidad_fraude, vetos_aplicados, senales_omitidas, agregacion, score_card)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb)
        on conflict (analisis_id) do nothing
        """,
        (analisis_id, reporte_id, perfil_sim.perfil_id, resultado["score_bruto"], resultado["score"],
         float(perfil.umbral_bajo), float(perfil.umbral_alto), resultado["decision_umbral"],
         resultado["revision_sugerida"], resultado.get("evidencia_determinante_id"),
         resultado.get("probabilidad_plagio"), resultado.get("probabilidad_fraude"),
         _json(score_card["vetos"]), _json(score_card["omitidas"]), _json(resultado["agregacion"]),
         _json(score_card)),
    )
    return score_card


def construir_vlm_salida() -> dict[str, Any]:
    salida = {"codigo": CODIGO_VLM_SIMULADO, "literal": None, "confianza": CONFIANZA_VLM_SIMULADA,
              "razonamiento": RAZONAMIENTO_VLM_SIMULADO, "evidencia_visual": [],
              "texto_en_imagen": None, "sin_infraccion": False}
    validar(salida, "vlm_salida.v1")
    return salida


def fila_clasificacion_vlm(analisis_id: str, reporte_id: str, modelo_id: str) -> dict[str, Any]:
    """[I] Columnas de `clasificaciones` (lote 08) para la fila `fuente = 'vlm'` simulada."""
    salida = construir_vlm_salida()
    return {
        "analisis_id": analisis_id, "reporte_id": reporte_id, "fuente": "vlm",
        "codigo_infraccion": salida["codigo"], "literal": None, "confianza": salida["confianza"],
        "razonamiento": salida["razonamiento"], "evidencia_visual": [], "respuesta_cruda": salida,
        "detalle": {}, "esquema_valido": True, "guardrails": dict(GUARDRAILS_SIMULADOS),
        "modelo_id": modelo_id, "prompt_version": PROMPT_VERSION_SIMULADO,
        "traza_id": f"simulador:{analisis_id}",
    }


def insertar_clasificacion_vlm(base: Conexion, analisis_id: str, reporte_id: str, modelo_id: str) -> str | None:
    """Inserta la clasificación VLM simulada y la fija como vigente. Devuelve su id."""
    fila = fila_clasificacion_vlm(analisis_id, reporte_id, modelo_id)
    existente = base.fila(
        "select id from public.clasificaciones where analisis_id = %s and fuente = 'vlm' "
        "order by creado_en desc limit 1",
        (analisis_id,),
    )
    if existente:
        clasificacion_id = str(existente["id"])
    else:
        insertada = base.fila(
            """
            insert into public.clasificaciones
              (analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza, razonamiento,
               evidencia_visual, respuesta_cruda, detalle, esquema_valido, guardrails, modelo_id,
               prompt_version, traza_id)
            values (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s, %s::jsonb, %s, %s, %s)
            returning id
            """,
            (fila["analisis_id"], fila["reporte_id"], fila["fuente"], fila["codigo_infraccion"], fila["literal"],
             fila["confianza"], fila["razonamiento"], _json(fila["evidencia_visual"]), _json(fila["respuesta_cruda"]),
             _json(fila["detalle"]), fila["esquema_valido"], _json(fila["guardrails"]), fila["modelo_id"],
             fila["prompt_version"], fila["traza_id"]),
        )
        if not insertada:
            return None
        clasificacion_id = str(insertada["id"])
    base.ejecutar(
        "update public.reportes set clasificacion_vigente_id = %s where id = %s and estado = 'en_analisis'",
        (clasificacion_id, reporte_id),
    )
    return clasificacion_id


def fijar_pipeline_version(base: Conexion, analisis_id: str) -> None:
    base.ejecutar("update public.analisis set pipeline_version = %s where id = %s", (PIPELINE_VERSION, analisis_id))


__all__ = [
    "CODIGO_VLM_SIMULADO", "CONFIANZA_VLM_SIMULADA", "RAZONAMIENTO_VLM_SIMULADO", "PROMPT_VERSION_SIMULADO",
    "ORDEN_FASES", "tomar", "latir", "completar", "reintentar", "marcar_incompleto", "leer_perfil",
    "leer_catalogo", "leer_evidencias_originales", "leer_estado_analisis", "leer_reporte", "insertar_etapas",
    "insertar_contexto", "insertar_derivadas", "insertar_senales", "insertar_scores_evidencia",
    "vetos_reporte", "omitidas_reporte", "construir_score_card", "insertar_score", "construir_vlm_salida",
    "fila_clasificacion_vlm", "insertar_clasificacion_vlm", "fijar_pipeline_version",
]
