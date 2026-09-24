"""Verificación barata del perfil vigente: capacidad, coherencia y formato.

Sin base de datos, sin red y sin opt-in. Responde en segundos dos preguntas:
¿todo lo que el perfil declara tiene capacidad real disponible? y ¿lo que cada
pieza emite (familia, política, identificadores) coincide con lo esperado?

También expone el comparador de desvío local-vs-snapshot que consume el arnés
E2E (T5). Los hallazgos nunca se convierten en excepciones dentro de la fábrica
de productores: se nombran para que el operador los vea antes de quemar el
recorrido completo.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

from qtpillo_pixelguard.perfil import SENALES_REQUIEREN_PRODUCTOR, cargar_perfil

RUTA_SNAPSHOT_DEFAULT = (
    Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "perfil_v10_produccion.json"
)
CLAVE_PERFIL_VIGENTE = "perfil-2026-09-v10"

#: Orden de fuerza de las políticas; un downgrade (p. ej. shadow) es legítimo,
#: una escalada del perfil por encima del catálogo es incoherencia.
_RANGO_POLITICA = {"informativa": 0, "degradante": 1, "bloqueante": 2}

# Identificadores sintéticos del chequeo de formato; nunca tocan la base.
_MODELO_ID_DINOV2 = "00000000-0000-4000-8000-0000000000d1"
_EVIDENCIA_ID = "00000000-0000-4000-8000-0000000000e1"
_REPORTE_ID = "00000000-0000-4000-8000-0000000000f1"
_ANALISIS_ID = "00000000-0000-4000-8000-0000000000a1"
_PERFIL_ID = "00000000-0000-4000-8000-0000000000b1"
_REVISION_DINOV2 = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"


class SnapshotInvalido(ValueError):
    """El snapshot del perfil no tiene la forma contractual."""


def cargar_snapshot_perfil(ruta: str | Path | None = None) -> dict[str, Any]:
    """Carga y valida el snapshot congelado del perfil vigente (sin red)."""
    destino = Path(ruta) if ruta else RUTA_SNAPSHOT_DEFAULT
    try:
        with open(destino, encoding="utf-8") as fh:
            datos = json.load(fh)
    except FileNotFoundError as exc:
        raise SnapshotInvalido(f"snapshot no encontrado: {destino}") from exc
    except json.JSONDecodeError as exc:
        raise SnapshotInvalido("snapshot json inválido") from exc
    if not isinstance(datos, dict):
        raise SnapshotInvalido("snapshot debe ser objeto")
    for clave in ("_meta", "perfil", "catalogo"):
        if clave not in datos:
            raise SnapshotInvalido(f"snapshot sin {clave!r}")
    if not isinstance(datos["_meta"], dict):
        raise SnapshotInvalido("snapshot._meta debe ser objeto")
    if not isinstance(datos["perfil"], dict):
        raise SnapshotInvalido("snapshot.perfil debe ser objeto")
    if not isinstance(datos["catalogo"], list):
        raise SnapshotInvalido("snapshot.catalogo debe ser lista")
    if datos["_meta"].get("clave") != CLAVE_PERFIL_VIGENTE:
        raise SnapshotInvalido(
            f"snapshot._meta.clave != {CLAVE_PERFIL_VIGENTE!r}"
        )
    return datos


def perfil_desde_snapshot(snapshot: dict[str, Any]) -> Any:
    """Construye el perfil inmutable desde la fila congelada, sin red."""
    fila = dict(snapshot["perfil"])
    if fila.get("perfil_id") is not None:
        fila["perfil_id"] = str(fila["perfil_id"])
    return cargar_perfil(fila)


def _doble_embeddings(_contextos: dict[str, Any]) -> dict[str, Any]:
    """Doble inerte: la capacidad se comprueba sin ejecutar la inferencia."""
    return {"mediciones_por_evidencia": {}, "embeddings": [], "artefactos": [],
            "metricas": {}}


def verificar_capacidad(
    perfil: Any, configuracion_worker: Any = None,
) -> dict[str, Any]:
    """Marca todo productor declarado sin capacidad real (fail-closed).

    Construye la fábrica productiva con la semilla DINOv2 —igual que el runtime—
    y reporta cada ejecutor resuelto al centinela `no_disponible` con su etapa,
    `productor_id`, `modelo_clave` y señales esperadas.
    """
    from .composicion import construir_productores_configurados

    config = configuracion_worker or SimpleNamespace(dinov2_modelo_dir=None)
    productores = construir_productores_configurados(
        perfil,
        registro={"dinov2_embeddings": _doble_embeddings},
        configuracion_worker=config,
        proveedores_ia=None,
        catnet=None,
        catnet_callbacks=None,
    )
    sin_capacidad: list[dict[str, Any]] = []
    total = 0
    con_capacidad = 0
    for etapa, ejecutores in productores.items():
        for ejecutor in ejecutores:
            total += 1
            declaracion = ejecutor.declaracion
            if getattr(ejecutor.callable, "no_disponible", False):
                sin_capacidad.append({
                    "etapa": etapa,
                    "productor_id": declaracion.productor_id,
                    "modelo_clave": declaracion.modelo_clave,
                    "senales": list(declaracion.senales_esperadas),
                })
            else:
                con_capacidad += 1
    return {
        "total_declarados": total,
        "con_capacidad": con_capacidad,
        "sin_capacidad": sin_capacidad,
    }


def verificar_coherencia(perfil: Any, catalogo: list[dict[str, Any]]) -> dict[str, Any]:
    """Cruza señales declaradas, familias, políticas, pesos y dueños.

    Reglas: cada señal del perfil existe en el catálogo con su familia/política;
    toda `senales_esperadas` está en `umbrales`; un peso positivo exige umbral y
    dueño único; toda señal canónica de inferencia tiene productor declarado.
    """
    catalogo_por_clave = {
        str(item["clave"]): item
        for item in catalogo
        if isinstance(item, dict) and item.get("clave")
    }
    umbrales = perfil.umbrales or {}
    hallazgos: list[dict[str, Any]] = []

    for clave, configuracion in umbrales.items():
        item = catalogo_por_clave.get(clave)
        if item is None:
            hallazgos.append({"tipo": "senal_fuera_de_catalogo", "senal": clave})
            continue
        if configuracion.get("familia") != item.get("familia"):
            hallazgos.append({
                "tipo": "familia_divergente", "senal": clave,
                "familia_esperada": item.get("familia"),
                "familia_declarada": configuracion.get("familia"),
            })
        if item.get("politica") is not None \
                and configuracion.get("politica") != item.get("politica"):
            # El perfil puede degradar una señal (productor shadow) por diseño;
            # una política más fuerte que el catálogo sí es incoherente.
            rango_perfil = _RANGO_POLITICA.get(configuracion.get("politica"), -1)
            rango_catalogo = _RANGO_POLITICA.get(item.get("politica"), -1)
            if rango_perfil > rango_catalogo:
                hallazgos.append({
                    "tipo": "politica_divergente", "senal": clave,
                    "politica_esperada": item.get("politica"),
                    "politica_declarada": configuracion.get("politica"),
                })

    duenos: dict[str, set[str]] = {}
    for etapa, declaraciones in (perfil.productores_por_etapa or {}).items():
        for declaracion in declaraciones:
            for senal in declaracion.senales_esperadas:
                if senal not in umbrales:
                    hallazgos.append({
                        "tipo": "senal_esperada_sin_umbral", "senal": senal,
                        "etapa": etapa, "productor_id": declaracion.productor_id,
                    })
                duenos.setdefault(senal, set()).add(declaracion.productor_id)

    for familia, claves in (perfil.pesos_intra or {}).items():
        for clave, peso in claves.items():
            if float(peso) > 0 and clave not in umbrales:
                hallazgos.append({
                    "tipo": "peso_sin_umbral", "senal": clave,
                    "familia": familia, "peso": peso,
                })

    for senal, productores in duenos.items():
        if len(productores) > 1:
            hallazgos.append({
                "tipo": "dueno_duplicado", "senal": senal,
                "productores": sorted(productores),
            })

    for senal in sorted(SENALES_REQUIEREN_PRODUCTOR):
        if senal not in duenos:
            hallazgos.append({"tipo": "senal_canonica_sin_productor", "senal": senal})

    return {
        "hallazgos": hallazgos,
        "senales_declaradas": len(umbrales),
        "productores": sum(
            len(declaraciones)
            for declaraciones in (perfil.productores_por_etapa or {}).values()
        ),
    }


def verificar_formato_identificadores() -> dict[str, Any]:
    """Regresión del formato de identificadores (UUID→str) promovida a chequeo.

    Usa el builder real `_preparar_embeddings_ca5` con filas psycopg (UUID) y
    exige que los candidatos queden como `str` y que la medición near-dup
    resulte `evaluada` con su valor.
    """
    from qtpillo_pixelguard.senales import evaluar_near_duplicates

    from .orquestacion.analisis import _preparar_embeddings_ca5

    declaracion = SimpleNamespace(
        productor_id="dinov2_embeddings",
        modelo_id=_MODELO_ID_DINOV2,
        revision_modelo=_REVISION_DINOV2,
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"embeddings": (declaracion,)},
        embeddings={
            "generacion_timeout_ms": {"desarrollo": 10000, "produccion": 10000},
            "busqueda_timeout_ms": {"desarrollo": 1000, "produccion": 1000},
        },
    )
    trabajo = {
        "analisis_id": _ANALISIS_ID,
        "perfil_ejecucion_id": _PERFIL_ID,
        "evidencia_ids": [_EVIDENCIA_ID],
    }

    def obtener(_eid, _modelo_id, _perfil_id, _revision):
        # Vector unitario (norma L2 1) exigido por el validador de embeddings.
        return {"embedding": [1.0] + [0.0] * 767}

    def buscar(_eid, _modelo_id, _perfil_id, _revision, _limite, _timeout=None):
        # Fila con el formato nativo de psycopg: identificadores `uuid.UUID`.
        return [{
            "evidencia_similar_id": UUID(_EVIDENCIA_ID),
            "reporte_similar_id": UUID(_REPORTE_ID),
            "similitud": 0.99,
            "creado_en": "2026-09-01T00:00:00+00:00",
        }]

    deps = {
        "obtener_embedding_ca5": obtener,
        "fijar_embedding_ca5": lambda *a, **k: None,
        "generar_embeddings_ca5": lambda _ctx: {"embeddings": []},
        "buscar_near_duplicates_ca5": buscar,
        "configuracion_worker": SimpleNamespace(entorno="desarrollo"),
    }
    _completos, contextos = _preparar_embeddings_ca5(
        deps, trabajo, perfil, [b"original"], [{}],
    )
    candidatos = contextos[_EVIDENCIA_ID]["candidatos"]
    ids_no_str = [
        candidato for candidato in candidatos
        if not isinstance(candidato.get("evidencia_similar_id"), str)
        or not isinstance(candidato.get("reporte_similar_id"), str)
    ]
    try:
        medicion = evaluar_near_duplicates(
            {"near_duplicates": contextos[_EVIDENCIA_ID]}, perfil, _EVIDENCIA_ID,
        )
    except Exception:  # noqa: BLE001 — un formato inválido es un hallazgo
        medicion = {}
    estado = medicion.get("estado")
    return {
        "ok": not ids_no_str and estado == "evaluada",
        "candidatos": len(candidatos),
        "ids_no_str": len(ids_no_str),
        "estado_medicion": estado,
        "valor": medicion.get("valor"),
    }


def _resumen(valor: Any, max_chars: int = 400) -> Any:
    texto = json.dumps(valor, sort_keys=True, default=str)
    return texto if len(texto) <= max_chars else texto[:max_chars] + "…"


def verificar_desvio_snapshot(perfil_local: Any, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Compara el perfil local contra el snapshot por claves, sin UUIDs.

    Excluye identificadores y timestamps: la comparación es por pipeline, pesos,
    umbrales (familia/política), bandas, regla de agregación, piso y modelos por
    clave. Un desvío señala que el arnés corre contra reglas distintas.
    """
    remoto = perfil_desde_snapshot(snapshot)
    desvios: list[dict[str, Any]] = []

    def _comparar(campo: str, local: Any, snapshot_valor: Any) -> None:
        if local != snapshot_valor:
            desvios.append({
                "campo": campo,
                "local": _resumen(local),
                "snapshot": _resumen(snapshot_valor),
            })

    _comparar("pipeline_etapas", list(perfil_local.pipeline_etapas),
              list(remoto.pipeline_etapas))
    _comparar("umbral_bajo", perfil_local.umbral_bajo, remoto.umbral_bajo)
    _comparar("umbral_alto", perfil_local.umbral_alto, remoto.umbral_alto)
    _comparar("metodo_agregacion", perfil_local.metodo_agregacion,
              remoto.metodo_agregacion)
    _comparar("minimo_senales", perfil_local.minimo_senales, remoto.minimo_senales)
    _comparar("familias_obligatorias", sorted(perfil_local.familias_obligatorias),
              sorted(remoto.familias_obligatorias))
    _comparar("pesos_familias", perfil_local.pesos_familias, remoto.pesos_familias)
    _comparar("pesos_intra", perfil_local.pesos_intra, remoto.pesos_intra)

    def _umbrales(perfil: Any) -> dict[str, Any]:
        return {
            clave: {"familia": config.get("familia"), "politica": config.get("politica")}
            for clave, config in (perfil.umbrales or {}).items()
        }

    _comparar("umbrales", _umbrales(perfil_local), _umbrales(remoto))

    def _modelos(perfil: Any) -> dict[str, list[str]]:
        return {
            etapa: sorted(str(d.modelo_clave or "") for d in declaraciones)
            for etapa, declaraciones in (perfil.productores_por_etapa or {}).items()
        }

    _comparar("modelos", _modelos(perfil_local), _modelos(remoto))

    return {"desvios": desvios, "iguales": not desvios}


__all__ = [
    "CLAVE_PERFIL_VIGENTE",
    "RUTA_SNAPSHOT_DEFAULT",
    "SnapshotInvalido",
    "cargar_snapshot_perfil",
    "perfil_desde_snapshot",
    "verificar_capacidad",
    "verificar_coherencia",
    "verificar_desvio_snapshot",
    "verificar_formato_identificadores",
]
