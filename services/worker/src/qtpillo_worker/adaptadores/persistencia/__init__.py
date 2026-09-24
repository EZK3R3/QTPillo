"""RPC, transacciones y repositorios PostgreSQL bajo el rol limitado del worker."""

from __future__ import annotations

import json
import os
from typing import Any, Optional

from ..storage import a_fila_derivada, validar_artefacto
from .etapas import proyectar_etapas

# Orden contractual de persistencia: etapas → contexto → derivadas →
# embeddings → señales → scores_evidencia → scores.
ORDEN_FASES = (
    "analisis_etapas",
    "contexto",
    "derivadas",
    "embeddings",
    "senales",
    "scores_evidencia",
    "scores",
)


def validar_previo_a_escribir(resultado: dict[str, Any]) -> None:
    """Barrera canónica antes de toda escritura: esquema cerrado + artefactos.

    Lanza ValueError si el resultado no es un `resultado_antifraude.v1`
    válido. El worker nunca persiste un inválido como válido.
    """
    import jsonschema

    aqui = os.path.dirname(os.path.abspath(__file__))
    base = ""
    actual = aqui
    for _ in range(10):
        prueba = os.path.join(actual, "packages", "contracts", "schemas")
        if os.path.isdir(prueba):
            base = prueba
            break
        padre = os.path.dirname(actual)
        if padre == actual:
            break
        actual = padre
    if not base:
        base = os.path.normpath(
            os.path.join(
                aqui, "..", "..", "..", "..", "..", "..",
                "packages", "contracts", "schemas",
            )
        )
    with open(
        os.path.join(base, "resultado_antifraude.v1.json"), encoding="utf-8"
    ) as fh:
        esquema = json.load(fh)
    try:
        with open(
            os.path.join(base, "senal_detalle.v1.json"), encoding="utf-8"
        ) as fh:
            detalle = json.load(fh)
        ref = esquema["$defs"]["senal"]["properties"]["detalle"]
        if ref.get("$ref") == "senal_detalle.v1.json":
            esquema["$defs"]["senal"]["properties"]["detalle"] = detalle
    except (KeyError, FileNotFoundError):
        pass
    jsonschema.validate(resultado, esquema)
    for arte in resultado.get("artefactos", []) or []:
        validar_artefacto(arte)


def construir_plan(
    resultado: dict[str, Any],
    analisis_id: str,
    reporte_id: str,
    perfil_id: str,
) -> list[dict[str, Any]]:
    """Plan ordenado de escritura por fase, con conteos esperados por fase."""
    evidencias = resultado.get("evidencias", []) or []
    n_senales = sum(len(e.get("senales", []) or []) for e in evidencias)
    return [
        {"fase": "analisis_etapas", "filas": len(resultado.get("etapas", []) or []),
         "analisis_id": analisis_id},
        {"fase": "contexto", "filas": 1, "analisis_id": analisis_id,
         "origen_dato": resultado.get("origen_dato")},
        {"fase": "derivadas", "filas": len(resultado.get("artefactos", []) or []),
         "analisis_id": analisis_id},
        {"fase": "embeddings", "filas": len(resultado.get("embeddings", []) or []),
         "analisis_id": analisis_id},
        {"fase": "senales", "filas": n_senales, "analisis_id": analisis_id},
        {"fase": "scores_evidencia", "filas": len(evidencias),
         "analisis_id": analisis_id},
        {"fase": "scores", "filas": 1, "analisis_id": analisis_id,
         "reporte_id": reporte_id, "perfil_id": perfil_id},
    ]


def verificar_orden_fases(fases: list[str]) -> None:
    """Las fases escritas deben seguir el orden contractual (subsecuencia válida)."""
    indices = [ORDEN_FASES.index(f) for f in fases]
    if indices != sorted(indices):
        raise ValueError(f"orden de persistencia violado: {fases}")
    if len(set(fases)) != len(fases):
        raise ValueError(f"fase duplicada: {fases}")


class MemoriaRepositorio:
    """Arnés en memoria con la forma de las tablas (sin Postgres).

    Una transacción por fase en orden declarado; ante rechazo se corrige el
    resultado, nunca se salta la validación. Guarda trazabilidad
    perfil–evidencias–agregación–artefactos–estado sin nulos.
    """

    def __init__(self) -> None:
        self.fases_escritas: list[str] = []
        self.tablas: dict[str, list[dict[str, Any]]] = {f: [] for f in ORDEN_FASES}
        self.fallos: list[dict[str, Any]] = []
        self.estados_analisis: dict[str, str] = {}

    def _fase(self, fase: str) -> None:
        verificar_orden_fases([*self.fases_escritas, fase])
        if fase not in self.fases_escritas:
            self.fases_escritas.append(fase)

    def escribir_etapas(self, analisis_id: str, etapas: list[dict], *, detalle: str = "detallado") -> None:
        self._fase("analisis_etapas")
        for etapa in proyectar_etapas(etapas, detalle):
            self.tablas["analisis_etapas"].append({"analisis_id": analisis_id, **etapa})

    def escribir_contexto(self, analisis_id: str, origen_dato: str, contexto: dict[str, Any] | None = None) -> None:
        self._fase("contexto")
        self.tablas["contexto"].append(
            {"analisis_id": analisis_id, "origen_dato": origen_dato, "contexto": contexto}
        )

    def escribir_derivadas(self, analisis_id: str, artefactos: list[dict]) -> None:
        self._fase("derivadas")
        for arte in artefactos:
            fila = a_fila_derivada(arte)
            self.tablas["derivadas"].append({"analisis_id": analisis_id, **fila})

    def escribir_embeddings(self, analisis_id: str, embeddings: list[dict]) -> None:
        self._fase("embeddings")
        for emb in embeddings:
            if len(emb.get("embedding", [])) != 768:
                raise ValueError("embedding_dimension_invalida: se espera 768")
            self.tablas["embeddings"].append({"analisis_id": analisis_id, **emb})

    def escribir_senales(self, analisis_id: str, evidencias: list[dict]) -> None:
        self._fase("senales")
        for ev in evidencias:
            for senal in ev.get("senales", []) or []:
                self.tablas["senales"].append(
                    {"analisis_id": analisis_id, "evidencia_id": ev["evidencia_id"],
                     **{k: v for k, v in senal.items() if k != "detalle"},
                     "detalle": senal.get("detalle", {})}
                )

    def escribir_scores_evidencia(self, analisis_id: str, evidencias: list[dict]) -> None:
        self._fase("scores_evidencia")
        for ev in evidencias:
            self.tablas["scores_evidencia"].append({
                "analisis_id": analisis_id,
                "evidencia_id": ev["evidencia_id"],
                "score_bruto": ev["score_bruto"],
                "score": ev["score"],
                "decision_umbral": ev["decision_umbral"],
                "probabilidad_plagio": ev.get("probabilidad_plagio"),
                "vetos_aplicados": ev.get("vetos_aplicados", []),
                "senales_evaluadas": ev.get("senales_evaluadas"),
                "senales_omitidas": ev.get("senales_omitidas", []),
                "confianza_media": ev.get("confianza_media"),
            })

    def escribir_scores(
        self, analisis_id: str, reporte_id: str, perfil_id: str,
        resultado: dict[str, Any], perfil: Any,
    ) -> dict[str, Any]:
        self._fase("scores")
        fila = {
            "id": f"score-{analisis_id}",
            "analisis_id": analisis_id,
            "reporte_id": reporte_id,
            "perfil_ejecucion_id": perfil_id,
            "score_bruto": resultado["score_bruto"],
            "score": resultado["score"],
            "umbral_bajo": float(perfil.umbral_bajo),
            "umbral_alto": float(perfil.umbral_alto),
            "decision_umbral": resultado["decision_umbral"],
            "revision_sugerida": resultado["revision_sugerida"],
            "evidencia_determinante_id": resultado["evidencia_determinante_id"],
            "probabilidad_plagio": resultado.get("probabilidad_plagio"),
            "probabilidad_fraude": resultado.get("probabilidad_fraude"),
            "agregacion": resultado["agregacion"],
            "artefactos": resultado.get("artefactos", []),
            "estado": "completado",
        }
        self.tablas["scores"].append(fila)
        self.estados_analisis[analisis_id] = "completado"
        return fila

    def persistir_resultado(
        self, resultado: dict[str, Any], trabajo: dict[str, Any], perfil: Any, contexto: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Escritura ordenada y validante de un resultado ya validado.

        Revalida el esquema cerrado antes de la primera fase: un inválido
        nunca alcanza persistencia aunque se invoque este método directo.
        """
        validar_previo_a_escribir(resultado)
        contexto = contexto if contexto is not None else trabajo.get("contexto")
        from ...contexto import perfil_requiere_contexto_geotemporal_reporte
        requiere_contexto = perfil_requiere_contexto_geotemporal_reporte(perfil)
        if contexto is None and requiere_contexto:
            raise ValueError("contexto_geotemporal_reporte_ausente")
        if contexto is not None:
            from ...contexto import validar_contexto
            validar_contexto(contexto)
        analisis_id = trabajo["analisis_id"]
        reporte_id = trabajo["reporte_id"]
        perfil_id = trabajo["perfil_ejecucion_id"]
        self.escribir_etapas(analisis_id, resultado.get("etapas", []) or [])
        if contexto is None:
            self.escribir_contexto(analisis_id, resultado.get("origen_dato", "simulado"))
        else:
            self.escribir_contexto(analisis_id, contexto.get("origen_dato", resultado.get("origen_dato", "simulado")), contexto)
        self.escribir_derivadas(analisis_id, resultado.get("artefactos", []) or [])
        self.escribir_embeddings(analisis_id, resultado.get("embeddings", []) or [])
        self.escribir_senales(analisis_id, resultado.get("evidencias", []) or [])
        self.escribir_scores_evidencia(analisis_id, resultado.get("evidencias", []) or [])
        return self.escribir_scores(analisis_id, reporte_id, perfil_id, resultado, perfil)

    def ya_persistido(self, analisis_id: str) -> bool:
        """Permite reanudar sin duplicar el score confirmado."""
        return any(f.get("analisis_id") == analisis_id for f in self.tablas["scores"])

    def registrar_fallo(
        self, analisis_id: str, reporte_id: Optional[str], codigo: str, mensaje: str
    ) -> None:
        self.fallos.append({
            "analisis_id": analisis_id, "reporte_id": reporte_id,
            "codigo": codigo, "mensaje": mensaje,
        })
        self.estados_analisis[analisis_id] = codigo

    def trazar(self, score_id: str) -> dict[str, Any]:
        """Dado scores.id, encadena perfil–análisis–evidencias–agregación–artefactos–estado."""
        fila = next((s for s in self.tablas["scores"] if s["id"] == score_id), None)
        if fila is None:
            raise KeyError(f"score inexistente: {score_id}")
        cadena = {
            "perfil_ejecucion_id": fila["perfil_ejecucion_id"],
            "analisis_id": fila["analisis_id"],
            "reporte_id": fila["reporte_id"],
            "evidencias": sorted({
                s["evidencia_id"] for s in self.tablas["scores_evidencia"]
                if s["analisis_id"] == fila["analisis_id"]
            }),
            "agregacion": fila["agregacion"],
            "artefactos": len(fila["artefactos"]),
            "estado": fila["estado"],
        }
        if any(v is None for v in cadena.values()):
            raise ValueError(f"trazabilidad con nulos: {cadena}")
        if not cadena["evidencias"]:
            raise ValueError("trazabilidad sin evidencias")
        return cadena


# Importación al final: mantiene el arnés puro disponible sin cargar psycopg ni
# abrir conexiones durante la importación del paquete.
from .postgres import PostgresRepositorio  # noqa: E402,F401
