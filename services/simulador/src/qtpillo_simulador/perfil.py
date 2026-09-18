"""Adaptador entre la fila de `antifraude.perfil_por_id()` y `qtpillo_pixelguard.perfil.cargar_perfil`.

`perfil_por_id` devuelve el perfil tal como está sembrado: `umbrales_senales.v1` no lleva
`familia` ni `politica` por señal (viven en `antifraude.senales_catalogo`) y `modelos`
lista `{etapa, modelo_id, clave, version}` sin `senales_esperadas`. `cargar_perfil` exige
ambas cosas y además un productor por cada etapa del pipeline con señales esperadas.
Este módulo completa la fila SOLO con datos leídos de la base (catálogo + perfil): no
introduce ningún umbral, peso ni orden propio.

Supuestos aislados en funciones pequeñas para corregirlos sin tocar el resto:
- `_senales_por_modelo`: cómo se reparten las señales de una etapa entre varios modelos
  (`duplicados` y `splicing` tienen dos) [I].
- `_productores_sin_modelo`: etapas del pipeline sin modelo de IA (`integridad`,
  `exif_gps`, `contexto`, ...) reciben una declaración estructural con `modelo_id`
  `MOTOR_LOCAL` que nunca llega a la base (las señales sin `requiere_modelo` se
  persisten con `modelo_id` null) [I].
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any

from qtpillo_pixelguard.perfil import (
    SENALES_DETERMINISTICAS_PREEVALUADAS,
    PerfilEjecucion,
    cargar_perfil,
)

MOTOR_LOCAL = "motor-local-sin-modelo"

# The simulator still reconstructs ``perfil-2026-09-v1`` from the pre-CA3
# migration snapshot.  Keep that fixture usable at this adapter boundary while
# the production profile remains unchanged; the PixelGuard loader correctly
# requires the explicit block for any newer profile carrying capture signals.
_CAPTURA_LEGACY_V1 = {
    "clientes_compatibles": ["qtpillo-pwa"],
    "bandas_precision_gps": [
        {"nombre": "fina", "max_m": 10},
        {"nombre": "aceptable", "max_m": 50},
        {"nombre": "maxima", "max_m": 200},
    ],
}


class PerfilNoAdaptable(ValueError):
    """La fila del perfil o el catálogo no permiten componer un perfil de PixelGuard."""


@dataclass(frozen=True)
class SenalCatalogo:
    clave: str
    familia: str
    etapa: str
    ambito: str
    tipo_valor: str
    politica: str
    requiere_modelo: bool
    activa: bool = True


@dataclass(frozen=True)
class PerfilSimulador:
    """Perfil listo para PixelGuard más lo que el simulador necesita al persistir."""

    perfil: PerfilEjecucion
    perfil_id: str
    clave: str
    calibrado: bool
    catalogo: dict[str, SenalCatalogo]
    modelo_por_etapa: dict[str, str] = field(default_factory=dict)
    modelo_por_senal: dict[str, str] = field(default_factory=dict)

    @property
    def senales_catalogo_activas(self) -> int:
        return sum(1 for s in self.catalogo.values() if s.activa)

    def modelo_de_etapa(self, etapa: str) -> str | None:
        return self.modelo_por_etapa.get(etapa)


def catalogo_desde_filas(filas: list[dict[str, Any]]) -> dict[str, SenalCatalogo]:
    catalogo: dict[str, SenalCatalogo] = {}
    for fila in filas:
        senal = SenalCatalogo(
            clave=str(fila["clave"]),
            familia=str(fila["familia"]),
            etapa=str(fila["etapa"]),
            ambito=str(fila["ambito"]),
            tipo_valor=str(fila["tipo_valor"]),
            politica=str(fila["politica"]),
            requiere_modelo=bool(fila["requiere_modelo"]),
            activa=bool(fila.get("activa", True)),
        )
        catalogo[senal.clave] = senal
    return catalogo


def _tokens(texto: str) -> set[str]:
    return {t for t in texto.replace("-", "_").split("_") if len(t) >= 3}


def _senales_por_modelo(
    etapa: str, modelos: list[dict[str, Any]], senales_etapa: list[str]
) -> dict[str, list[str]]:
    """[I] Reparte las señales de una etapa entre sus modelos sin colisiones.

    Un modelo: todas las señales. Varios: cada señal va al modelo cuya `clave` comparte
    un token con la clave de la señal (`hash-phash-imagehash` ↔ `phash_dup`,
    `embedding-dinov2-base` ↔ `embedding_near_dup`, `splicing-trufor` ↔ `trufor_prob`);
    las señales sin coincidencia van al primer modelo aún sin señales o, en su defecto,
    al primero. Corregir aquí si el catálogo publica la relación de forma explícita.
    """
    reparto: dict[str, list[str]] = {m["modelo_id"]: [] for m in modelos}
    if not modelos:
        return reparto
    if len(modelos) == 1:
        reparto[modelos[0]["modelo_id"]] = list(senales_etapa)
        return reparto
    # Los tokens comunes a todos los modelos de la etapa (p. ej. «splicing») no discriminan.
    tokens_modelo = {m["modelo_id"]: _tokens(str(m.get("clave", ""))) for m in modelos}
    comunes = set.intersection(*tokens_modelo.values()) if tokens_modelo else set()
    pendientes: list[str] = []
    for senal in senales_etapa:
        tokens_senal = _tokens(senal) - comunes
        destino = next(
            (m["modelo_id"] for m in modelos if (tokens_modelo[m["modelo_id"]] - comunes) & tokens_senal),
            None,
        )
        if destino is None:
            pendientes.append(senal)
        else:
            reparto[destino].append(senal)
    for senal in pendientes:
        vacio = next((mid for mid, lista in reparto.items() if not lista), modelos[0]["modelo_id"])
        reparto[vacio].append(senal)
    return reparto


def _productores_sin_modelo(etapas_pipeline: list[str], con_modelo: set[str]) -> list[dict[str, Any]]:
    """[I] Declaración estructural para etapas sin modelo de IA en el perfil.

    `cargar_perfil` exige un productor por etapa con señales esperadas; estas etapas las
    calcula el motor (o el simulador) sin modelo. `senales_esperadas` vacía: no se ejecuta
    ningún productor en modo `ejecutores`.
    """
    return [
        {"etapa": etapa, "modelo_id": MOTOR_LOCAL, "productor_id": f"{etapa}_{MOTOR_LOCAL}",
         "senales_esperadas": []}
        for etapa in etapas_pipeline
        if etapa not in con_modelo
    ]


def preparar_perfil(fila: dict[str, Any], catalogo: dict[str, SenalCatalogo]) -> PerfilSimulador:
    """Completa la fila de `perfil_por_id` con el catálogo y la carga en PixelGuard."""
    if not fila:
        raise PerfilNoAdaptable("perfil_por_id no devolvió fila (perfil inexistente o sin permiso)")
    fila = deepcopy(fila)
    perfil_id = str(fila.get("perfil_id") or "")
    if not perfil_id:
        raise PerfilNoAdaptable("perfil sin perfil_id")
    umbrales = fila.get("umbrales") or {}
    senales_cfg = umbrales.get("senales", umbrales) if isinstance(umbrales, dict) else None
    if not isinstance(senales_cfg, dict) or not senales_cfg:
        raise PerfilNoAdaptable("perfil.umbrales.senales vacío")

    for clave, cfg in senales_cfg.items():
        if not isinstance(cfg, dict):
            raise PerfilNoAdaptable(f"perfil.umbrales.{clave}: no es objeto")
        senal = catalogo.get(clave)
        if senal is None:
            raise PerfilNoAdaptable(f"señal {clave} del perfil no está en senales_catalogo")
        cfg.setdefault("familia", senal.familia)
        cfg.setdefault("politica", senal.politica)

    pipeline = fila.get("pipeline") or {}
    if (
        pipeline.get("version") == "v1"
        and "captura" not in pipeline
        and {"captura_en_vivo", "precision_gps", "hash_coincide"} & set(senales_cfg)
    ):
        pipeline["captura"] = deepcopy(_CAPTURA_LEGACY_V1)

    etapas_pipeline = list(pipeline.get("etapas") or [])
    modelos_crudos = list(fila.get("modelos") or [])
    for m in modelos_crudos:
        m["modelo_id"] = str(m["modelo_id"])
    modelos_por_etapa: dict[str, list[dict[str, Any]]] = {}
    for m in modelos_crudos:
        modelos_por_etapa.setdefault(str(m["etapa"]), []).append(m)

    modelo_por_senal: dict[str, str] = {}
    modelos_decl: list[dict[str, Any]] = []
    for etapa, modelos in modelos_por_etapa.items():
        senales_etapa = sorted(
            c
            for c, cfg in senales_cfg.items()
            if catalogo[c].etapa == etapa
            and c not in SENALES_DETERMINISTICAS_PREEVALUADAS
        )
        reparto = _senales_por_modelo(etapa, modelos, senales_etapa)
        for indice, m in enumerate(modelos):
            asignadas = reparto.get(m["modelo_id"], [])
            for senal in asignadas:
                modelo_por_senal[senal] = m["modelo_id"]
            modelos_decl.append({
                "etapa": etapa, "modelo_id": m["modelo_id"],
                "productor_id": f"{etapa}_{m.get('clave') or m['modelo_id']}_{indice}",
                "senales_esperadas": asignadas,
            })
    modelos_decl.extend(_productores_sin_modelo(etapas_pipeline, set(modelos_por_etapa)))
    fila["modelos"] = modelos_decl
    fila["perfil_id"] = perfil_id
    fila.setdefault("clave", "")
    fila["calibrado"] = bool(fila.get("calibrado", False))

    try:
        perfil = cargar_perfil(fila)
    except Exception as exc:  # noqa: BLE001 - se reexpone con contexto
        raise PerfilNoAdaptable(f"cargar_perfil rechazó el perfil {perfil_id}: {exc}") from exc

    modelo_por_etapa = {etapa: modelos[0]["modelo_id"] for etapa, modelos in modelos_por_etapa.items()}
    return PerfilSimulador(
        perfil=perfil, perfil_id=perfil_id, clave=str(fila.get("clave") or perfil.clave),
        calibrado=bool(fila["calibrado"]), catalogo=dict(catalogo),
        modelo_por_etapa=modelo_por_etapa, modelo_por_senal=modelo_por_senal,
    )


__all__ = [
    "MOTOR_LOCAL", "PerfilNoAdaptable", "SenalCatalogo", "PerfilSimulador",
    "catalogo_desde_filas", "preparar_perfil",
]
