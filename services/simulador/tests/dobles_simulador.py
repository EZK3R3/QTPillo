"""Dobles y datos de prueba del simulador (sin red ni base); los importan `conftest.py` y los tests.

Vive fuera de `conftest.py` para que `from dobles_simulador import …` resuelva igual con
`--import-mode=importlib` cuando el gate compartido colecciona varias carpetas de tests a la
vez (el nombre `conftest` lo toma la primera carpeta que entra en `sys.path`).

- `perfil_seed_fila()`: la fila que devolvería `perfil_por_id()` para el perfil sembrado
  (`perfil-2026-09-v1`), reconstruida desde las migraciones 22, 23 y 24 para que las
  pruebas ejerzan la configuración real y no una copia.
- `catalogo_filas_seed()`: `antifraude.senales_catalogo` sembrado (lote 22).
- `ConexionFalsa`: doble de `base.Conexion` que registra SQL, transacciones y respuestas.
- `respuestas_corrida()`: respuestas canónicas de una corrida reservada.
"""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Any

RAIZ = Path(__file__).resolve().parents[3]
MIGRACIONES = RAIZ / "supabase" / "migrations"
PERFIL_SEED_ID = "0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e"
ANALISIS_ID = "30000000-0000-4000-8000-0000000000c1"
REPORTE_ID = "30000000-0000-4000-8000-0000000000a1"
EVIDENCIA_IDS = ("30000000-0000-4000-8000-0000000000e1", "30000000-0000-4000-8000-0000000000e2",
                 "30000000-0000-4000-8000-0000000000e3")

MODELOS_SEED = {
    "ia_generada": ["detector-ia-siglip-dinov2"], "recaptura": ["recaptura-fft-gb"],
    "splicing": ["splicing-trufor", "splicing-catnet"], "duplicados": ["hash-phash-imagehash", "embedding-dinov2-base"],
    "embeddings": ["embedding-dinov2-base"], "redaccion": ["redaccion-egoblur-gen2"], "ocr_placa": ["ocr-fast-alpr"],
    "deteccion": ["deteccion-objetos"], "clasificacion_vlm": ["vlm-claude-haiku-4-5"],
    "motor_reglas": ["motor-reglas-pico-placa"],
}


def modelo_id_de(clave: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"qtpillo.modelos_ia.{clave}"))


def _configuracion_seed(clave: str) -> dict[str, Any]:
    src = (MIGRACIONES / "20260908002300_23_datos_modelos_configuraciones.sql").read_text(encoding="utf-8")
    m = re.search(r"values \('%s', 1,\s*'(.*?)'::jsonb" % re.escape(clave), src, re.S)
    assert m, f"configuración {clave} no encontrada en el lote 23"
    return json.loads(m.group(1))


_PATRON_CATALOGO = re.compile(
    r"\(\s*'([a-z_0-9]+)'\s*,\s*'([a-z_]+)'\s*,\s*'([a-z_]+)'\s*,\s*'(reporte|evidencia)'\s*,\s*'(continuo|booleano)'"
    r"\s*,\s*(?:'[^']*'|null)\s*,\s*'([a-z_]+)'\s*,\s*'([a-z]+)'\s*,\s*(?:'[^']*'::jsonb|'\{\}'::jsonb)\s*,\s*(true|false)"
    r"\s*,\s*(true|false)\s*,\s*(?:'(?:[^']|'')*'::jsonb|null)\s*,\s*'([a-z]+)'", re.S)


def catalogo_filas_seed() -> list[dict[str, Any]]:
    src = (MIGRACIONES / "20260908002200_22_datos_senales_catalogo.sql").read_text(encoding="utf-8")
    src = re.sub(r"--[^\n]*", "", src)
    filas = [
        {"clave": m.group(1), "familia": m.group(2), "etapa": m.group(3), "ambito": m.group(4),
         "tipo_valor": m.group(5), "requiere_modelo": m.group(8) == "true", "politica": m.group(10), "activa": True}
        for m in _PATRON_CATALOGO.finditer(src)
    ]
    assert len(filas) == 17, f"el lote 22 siembra 17 señales, se leyeron {len(filas)}"
    return filas


def perfil_seed_fila() -> dict[str, Any]:
    modelos = [
        {"etapa": etapa, "modelo_id": modelo_id_de(clave), "clave": clave, "version": "seed"}
        for etapa, claves in MODELOS_SEED.items() for clave in claves
    ]
    return {
        "perfil_id": PERFIL_SEED_ID, "clave": "perfil-2026-09-v1", "calibrado": False,
        "pipeline": _configuracion_seed("pipeline"), "pesos": _configuracion_seed("pesos_senales"),
        "umbrales": _configuracion_seed("umbrales_senales"), "bandas": _configuracion_seed("umbrales_score"),
        "regla_agregacion": {"version": 1, "metodo": "minimo_con_consenso",
                             "divergencia_max_puntos": 25, "confianza_minima_veto": 0.80},
        "modelos": modelos,
    }


class ConexionFalsa:
    """Doble de `base.Conexion`: registra cada sentencia con el índice de transacción."""

    def __init__(self, respuestas: dict[str, Any] | None = None, *, usuario: str = "qtpillo_simulador",
                 fallar_en: dict[str, Exception] | None = None):
        self.respuestas: dict[str, Any] = {"current_user": [{"usuario": usuario}], **(respuestas or {})}
        self.fallar_en = fallar_en or {}
        self.sentencias: list[dict[str, Any]] = []
        self.commits = 0
        self.rollbacks = 0
        self.transaccion = 0
        self.cerrada = False

    def _registrar(self, sql: str, params) -> Any:
        for patron, exc in self.fallar_en.items():
            if patron in sql:
                self.sentencias.append({"sql": sql, "params": tuple(params), "tx": self.transaccion, "fallo": True})
                raise exc
        self.sentencias.append({"sql": sql, "params": tuple(params), "tx": self.transaccion})
        for patron, valor in self.respuestas.items():
            if patron in sql:
                return valor(params) if callable(valor) else valor
        return []

    def fila(self, sql: str, params=()) -> dict[str, Any] | None:
        filas = self._registrar(sql, params)
        return filas[0] if filas else None

    def filas(self, sql: str, params=()) -> list[dict[str, Any]]:
        return list(self._registrar(sql, params))

    def ejecutar(self, sql: str, params=()) -> None:
        self._registrar(sql, params)

    def commit(self) -> None:
        self.commits += 1
        self.transaccion += 1

    def rollback(self) -> None:
        self.rollbacks += 1
        self.transaccion += 1

    def close(self) -> None:
        self.cerrada = True

    # ayudas de aserción
    def sql_de(self, fragmento: str) -> list[dict[str, Any]]:
        return [s for s in self.sentencias if fragmento in s["sql"]]

    def todo_el_sql(self) -> str:
        return "\n".join(s["sql"] for s in self.sentencias)


NUMERO_EXPEDIENTE = "QTP-2026-000123"


def respuestas_corrida(perfil_fila: dict[str, Any], catalogo_filas: list[dict[str, Any]], *,
                       n_evidencias: int = 1, analisis_id: str = ANALISIS_ID, reporte_id: str = REPORTE_ID,
                       intento: int = 1, estado_final: str = "completado",
                       numero_expediente: str = NUMERO_EXPEDIENTE) -> dict[str, Any]:
    """Respuestas canónicas de una corrida reservada para `ConexionFalsa`."""
    tomas = iter([[{"analisis_id": analisis_id, "reporte_id": reporte_id, "version": 1, "intento": intento,
                    "perfil_ejecucion_id": perfil_fila["perfil_id"]}]])

    def tomar(_params):
        return next(tomas, [])

    # El número existe desde la creación: la primera lectura (corrida reservada) lo ve; tras el cierre la RLS del
    # simulador ya no deja ver el reporte.
    lecturas_reporte = iter([[{"numero_expediente": numero_expediente, "estado": "en_analisis"}]])

    def leer_reporte(_params):
        return next(lecturas_reporte, [])

    return {
        "tomar_analisis_simulado": tomar,
        "antifraude.perfil_por_id": [dict(perfil_fila)],
        "antifraude.senales_catalogo": list(catalogo_filas),
        "from public.evidencias where reporte_id": [{"id": EVIDENCIA_IDS[i], "orden": i + 1} for i in range(n_evidencias)],
        "insert into public.clasificaciones": [{"id": "30000000-0000-4000-8000-0000000000f1"}],
        "select id from public.clasificaciones": [],
        "select estado::text as estado from public.analisis": [{"estado": estado_final}],
        "from public.reportes where id": leer_reporte,
    }
