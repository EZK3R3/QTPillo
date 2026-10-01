"""Interpretación en memoria del perfil fijado; sin consultar el perfil vigente ni PostgreSQL.

El perfil es la única fuente de configuración de la corrida: pipeline, pesos de
dos niveles, umbrales/normalización, bandas, regla de agregación y productores
por etapa. Ausente, inválido o inconsistente → error contractual, sin defaults
ocultos y sin emitir resultado de negocio válido.
"""

from __future__ import annotations

from typing import Any, Optional
import math

from pydantic import BaseModel, ConfigDict, computed_field, field_validator

from .contratos import (
    ETAPAS_VALIDAS,
    FAMILIAS_VALIDAS,
    METODO_AGREGACION,
    VERSION_RESULTADO,
    ConfiguracionCaptura,
    PerfilAusente,
    PerfilInvalido,
    ProductorDeclaracion,
    validar_clave_senal,
    validar_propiedad_senales,
    validar_uuid,
)


# Las señales CA3 se materializan antes del runtime de productores. Nunca son
# propiedad de una fila de `perfil_modelos`, aunque compartan una etapa pública
# con productores de inferencia.
SENALES_DETERMINISTICAS_PREEVALUADAS = frozenset(
    {
        "hash_coincide",
        "captura_en_vivo",
        "precision_gps",
        "exif_consistente",
        "c2pa_valida",
    }
)

# Ownership canónico de las señales que sí requieren un productor. La clave de
# modelo viene del RPC `perfil_por_id`; no se infiere por familia porque una
# misma etapa puede contener múltiples modelos con salidas distintas.
SENALES_POR_MODELO_CLAVE: dict[str, tuple[str, ...]] = {
    "detector-ia-siglip-dinov2": ("ia_generada_prob",),
    "innti-dev": ("ia_generada_prob",),
    "recaptura-fft-gb": ("moire_fft",),
    "recaptura-qtpillo-fft-v1": ("moire_fft",),
    "splicing-trufor": ("trufor_prob",),
    "splicing-catnet": ("splicing_prob",),
    "embedding-dinov2-base": ("embedding_near_dup",),
    "embedding-dinov2-base-f9e44c8": ("embedding_near_dup",),
    "hash-phash-imagehash": ("sha256_dup", "phash_dup"),
    "motor-reglas-pico-placa": (
        "gps_en_ciudad",
        "exif_gps_desvio",
    ),
    "contexto-geotemporal-reporte": (
        "hora_vs_sol",
        "clima_coherente",
        "osm_coherente",
    ),
    "deteccion-objetos": ("calidad_imagen",),
    "redaccion-egoblur-gen2": (),
    "ocr-fast-alpr": (),
    "ocr-plate-recognizer": (),
    "vlm-innti-dev": (),
    "vlm-innti-dsp": (),
}

#: Modelos VLM de percepción servidos por el proveedor corporativo innti. Una
#: misma clave se usa en dos etapas y su ownership depende de la etapa:
#: `deteccion` produce `calidad_imagen`; `clasificacion_vlm` no produce señal
#: (persiste una clasificación, no una medición de score).
MODELOS_VLM_INNTI = frozenset({"vlm-innti-dev", "vlm-innti-dsp"})
SENALES_VLM_INNTI_POR_ETAPA: dict[str, tuple[str, ...]] = {
    "deteccion": ("calidad_imagen",),
    "clasificacion_vlm": (),
}

SENALES_REQUIEREN_PRODUCTOR = frozenset(
    senal
    for senales in SENALES_POR_MODELO_CLAVE.values()
    for senal in senales
)

# Versiones que requieren el bloque de recaptura / IA generada / splicing. La
# validación es acumulativa: v9 exige todo lo de v8 y además su bloque propio.
VERSIONES_CON_RECAPTURA = frozenset({"v7", "v8", "v9", "v10"})
VERSIONES_CON_IA_GENERADA = frozenset({"v8", "v9", "v10"})
VERSIONES_CON_SPLICING = frozenset({"v9", "v10"})

# El pin exacto por versión de perfil: v10 (vigente) exige la revisión v2 del
# prompt; v8/v9 son contratos históricos inmutables y conservan v1. Sin este pin
# por versión, con código nuevo y DB aún en v9 el perfil vigente seguiría cargando
# (fail-closed por aceptación revocada) durante la ventana de despliegue.
IA_GENERADA_REVISION_AUTORIZADA = "innti-dev+prompt:ia-generada.v2"
IA_GENERADA_PROMPT_VERSION = "ia-generada.v2"
IA_GENERADA_REVISION_AUTORIZADA_V1 = "innti-dev+prompt:ia-generada.v1"
IA_GENERADA_PROMPT_VERSION_V1 = "ia-generada.v1"

SPLICING_REVISION_AUTORIZADA = "331b8059c3f55efec1d9075de79dd153413f2061"
SPLICING_PESOS_CLAVE = "CAT_full_v2"
SPLICING_CORTE_LOCALIZACION = 0.5
SPLICING_MAPA_MAX_LADO_PX = 1024
SPLICING_TIMEOUT_MS_POR_EVIDENCIA = 150000
SPLICING_TIMEOUT_MS_CORRIDA = 450000
SPLICING_CATEGORIAS_VISIBLES = frozenset({"splicing", "copy_move"})

# Allowlist explícita de claves de perfil cuya compuerta de splicing es amplia en
# shadow: la clave `splicing` debe estar AUSENTE de `compuertas` (etapa
# incondicional). Cualquier forma presente —incluido `{}`— es inválida (paridad
# con `minProperties: 1` de senal_condicion.v1). Los perfiles futuros deciden su
# compuerta en su propio CA: nunca heredan la amplia por un umbral implícito.
# v14 es un clon del pipeline v10 de v13 (migración 117) y conserva esa forma por
# decisión explícita de su CA, no por herencia implícita.
COMPUERTA_AMPLIA_PERMITIDA = frozenset({"perfil-2026-09-v13", "perfil-2026-09-v14"})

_SENALES_POR_ETAPA_CANONICA: dict[str, tuple[str, ...]] = {
    "integridad": (
        "hash_coincide",
        "captura_en_vivo",
        "precision_gps",
        "c2pa_valida",
    ),
    "exif_gps": ("gps_en_ciudad", "exif_gps_desvio", "exif_consistente"),
    "contexto": ("hora_vs_sol", "clima_coherente", "osm_coherente"),
    "duplicados": ("embedding_near_dup", "sha256_dup", "phash_dup"),
    "recaptura": ("moire_fft",),
    "ia_generada": ("ia_generada_prob",),
    "splicing": ("trufor_prob", "splicing_prob"),
    "deteccion": ("calidad_imagen",),
}


class PerfilEjecucion(BaseModel):
    """Perfil fijado validado (Pydantic v2, inmutable, extra forbid)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    perfil_id: str
    clave: str = ""
    pipeline_etapas: tuple[str, ...]
    compuertas: dict[str, Any]
    minimo_senales: int
    familias_obligatorias: tuple[str, ...]
    pesos_familias: dict[str, float]
    pesos_intra: dict[str, dict[str, float]]
    umbrales: dict[str, dict[str, Any]]
    umbral_bajo: float
    umbral_alto: float
    metodo_agregacion: str
    divergencia_max_puntos: float
    confianza_minima_veto: float
    productores_por_etapa: dict[str, tuple[ProductorDeclaracion, ...]]
    calibrado: bool
    near_dup_umbral: float | None
    phash_hamming_max: int | None
    duplicados_ventana_dias: int | None = None
    duplicados_limite_candidatos: int | None = None
    embeddings: dict[str, dict[str, int]] | None = None
    captura: Optional[ConfiguracionCaptura] = None
    recaptura: dict[str, Any] | None = None
    ia_generada: dict[str, Any] | None = None
    splicing: dict[str, Any] | None = None

    @computed_field  # type: ignore[misc]
    @property
    def modelos_por_etapa(self) -> dict[str, str]:
        """Backward compat: primer `modelo_id` por etapa (escalar str).

        `analisis.py:326-327` consume `perfil.modelos_por_etapa.get("redaccion")`
        esperando un escalar. El campo real es `productores_por_etapa` (tupla
        de declaraciones); este computed_field expone un solo `modelo_id` por
        etapa para los callers que aún lo esperan escalar.
        """
        return {
            etapa: prods[0].modelo_id
            for etapa, prods in self.productores_por_etapa.items()
            if prods
        }

    @field_validator("umbrales")
    @classmethod
    def _umbrales_familia_politica(
        cls, v: dict[str, dict[str, Any]]
    ) -> dict[str, dict[str, Any]]:
        for clave, cfg in v.items():
            familia = cfg.get("familia") if isinstance(cfg, dict) else None
            politica = cfg.get("politica") if isinstance(cfg, dict) else None
            if familia not in FAMILIAS_VALIDAS:
                raise ValueError(
                    f"perfil.umbrales.{clave}: familia ausente o desconocida {familia!r}"
                )
            if politica not in ("bloqueante", "degradante", "informativa"):
                raise ValueError(
                    f"perfil.umbrales.{clave}: politica debe ser "
                    "bloqueante|degradante|informativa"
                )
        return v

    def peso_nominal(self, clave: str, familia: str) -> float:
        return float(self.pesos_familias[familia] * self.pesos_intra[familia][clave])


def _exigir(dato: Any, mensaje: str) -> Any:
    if dato is None:
        raise PerfilInvalido(mensaje)
    return dato


def _compuerta_menciona(compuertas: Any, clave: str) -> bool:
    """True si alguna cláusula de compuerta referencia la señal indicada."""
    if not isinstance(compuertas, dict):
        return False
    for valor in compuertas.values():
        if not isinstance(valor, dict):
            continue
        for modo in ("cualquiera", "todas"):
            clausulas = valor.get(modo)
            if not isinstance(clausulas, list):
                continue
            for clausula in clausulas:
                if isinstance(clausula, dict) and clausula.get("clave") == clave:
                    return True
    return False


def _clausulas_compuerta(condicion: Any) -> list[dict[str, Any]] | None:
    """Cláusulas de una compuerta, o None si la forma no es un único grupo."""
    if not isinstance(condicion, dict):
        return None
    modos = [modo for modo in ("cualquiera", "todas") if modo in condicion]
    if len(modos) != 1:
        return None
    clausulas = condicion.get(modos[0])
    if not isinstance(clausulas, list):
        return None
    return [c for c in clausulas if isinstance(c, dict)]


def _numero_crudo(
    valor: Any,
    campo: str,
    *,
    entero: bool = False,
    minimo: float | None = None,
    maximo: float | None = None,
) -> None:
    """Rechaza tipos coercibles antes de canonicalizar el perfil."""
    if entero:
        valido = isinstance(valor, int) and not isinstance(valor, bool)
    else:
        try:
            valido = (
                isinstance(valor, (int, float))
                and not isinstance(valor, bool)
                and math.isfinite(float(valor))
            )
        except (OverflowError, ValueError):
            valido = False
    if not valido:
        tipo = "entero" if entero else "número finito"
        raise PerfilInvalido(f"{campo}: debe ser {tipo} sin coerción")
    numerico = valor if entero else float(valor)
    if (
        (minimo is not None and numerico < minimo)
        or (maximo is not None and numerico > maximo)
    ):
        raise PerfilInvalido(f"{campo}: fuera de rango")


def _preflight_numericos(fijado: dict[str, Any]) -> None:
    """Valida números del payload original antes de cualquier float/int."""
    pipeline = fijado.get("pipeline")
    if isinstance(pipeline, dict):
        if "minimo_senales" in pipeline:
            _numero_crudo(pipeline["minimo_senales"], "perfil.pipeline.minimo_senales", entero=True, minimo=1)
        if "near_dup_umbral" in pipeline:
            _numero_crudo(pipeline["near_dup_umbral"], "perfil.pipeline.near_dup_umbral", minimo=0, maximo=1)
        if "phash_hamming_max" in pipeline:
            _numero_crudo(pipeline["phash_hamming_max"], "perfil.pipeline.phash_hamming_max", entero=True, minimo=0, maximo=64)
        if "duplicados_ventana_dias" in pipeline:
            _numero_crudo(pipeline["duplicados_ventana_dias"], "perfil.pipeline.duplicados_ventana_dias", entero=True, minimo=1, maximo=3650)
        if "duplicados_limite_candidatos" in pipeline:
            _numero_crudo(pipeline["duplicados_limite_candidatos"], "perfil.pipeline.duplicados_limite_candidatos", entero=True, minimo=1, maximo=1000)

    pesos = fijado.get("pesos")
    familias = pesos.get("familias") if isinstance(pesos, dict) else None
    if isinstance(familias, dict):
        for familia, bloque in familias.items():
            if not isinstance(bloque, dict):
                continue
            if "peso" in bloque:
                _numero_crudo(bloque["peso"], f"perfil.pesos.familias.{familia}.peso", minimo=0, maximo=1)
            senales = bloque.get("senales")
            if isinstance(senales, dict):
                for clave, valor in senales.items():
                    _numero_crudo(valor, f"perfil.pesos.familias.{familia}.senales.{clave}", minimo=0, maximo=1)

    umbrales_raw = fijado.get("umbrales")
    senales_cfg = umbrales_raw.get("senales", umbrales_raw) if isinstance(umbrales_raw, dict) else None
    if isinstance(senales_cfg, dict):
        for clave, cfg in senales_cfg.items():
            if not isinstance(cfg, dict):
                continue
            params = cfg.get("params")
            if isinstance(params, dict):
                for nombre in ("v_bueno", "v_malo"):
                    if nombre in params:
                        _numero_crudo(params[nombre], f"perfil.umbrales.{clave}.params.{nombre}")
                for nombre in ("p_verdadero", "p_falso", "p_nulo"):
                    if nombre in params:
                        _numero_crudo(params[nombre], f"perfil.umbrales.{clave}.params.{nombre}", minimo=0, maximo=100)
            if "umbral" in cfg and cfg["umbral"] is not None:
                _numero_crudo(cfg["umbral"], f"perfil.umbrales.{clave}.umbral")
            veto = cfg.get("veto")
            if isinstance(veto, dict):
                if "valor" in veto:
                    _numero_crudo(veto["valor"], f"perfil.umbrales.{clave}.veto.valor")
                if "tope_score" in veto:
                    _numero_crudo(veto["tope_score"], f"perfil.umbrales.{clave}.veto.tope_score", entero=True, minimo=0, maximo=100)

    bandas = fijado.get("bandas")
    if isinstance(bandas, dict):
        for nombre in ("umbral_bajo", "umbral_alto"):
            if nombre in bandas:
                _numero_crudo(bandas[nombre], f"perfil.bandas.{nombre}", minimo=0, maximo=100)

    regla = fijado.get("regla_agregacion")
    if isinstance(regla, dict):
        if "divergencia_max_puntos" in regla:
            _numero_crudo(regla["divergencia_max_puntos"], "perfil.regla_agregacion.divergencia_max_puntos", minimo=0, maximo=100)
        if "confianza_minima_veto" in regla:
            _numero_crudo(regla["confianza_minima_veto"], "perfil.regla_agregacion.confianza_minima_veto", minimo=0, maximo=1)


def cargar_perfil(fijado: Any) -> PerfilEjecucion:
    """Valida estrictamente el perfil fijado en memoria. Sin defaults ocultos."""
    if fijado is None:
        raise PerfilAusente("perfil de ejecución ausente: sin perfil no hay corrida válida")
    if not isinstance(fijado, dict):
        raise PerfilInvalido("perfil: debe ser objeto en memoria")

    _preflight_numericos(fijado)

    perfil_id = _exigir(fijado.get("perfil_id"), "perfil: falta perfil_id")
    validar_uuid(perfil_id, "perfil_id")

    pipeline = _exigir(fijado.get("pipeline"), "perfil: falta pipeline")
    etapas = _exigir(pipeline.get("etapas"), "perfil.pipeline: faltan etapas")
    if not isinstance(etapas, list) or not 1 <= len(etapas) <= 16:
        raise PerfilInvalido("perfil.pipeline.etapas: 1..16")
    if len(set(etapas)) != len(etapas):
        raise PerfilInvalido("perfil.pipeline.etapas: duplicadas")
    if "compuertas" not in pipeline:
        raise PerfilInvalido("perfil.pipeline: falta compuertas explícitas")
    compuertas = pipeline.get("compuertas")
    if not isinstance(compuertas, dict):
        raise PerfilInvalido("perfil.pipeline.compuertas: debe ser objeto")
    embeddings_config = pipeline.get("embeddings")
    version_pipeline = pipeline.get("version")
    recaptura_config = pipeline.get("recaptura")
    ia_generada_config = pipeline.get("ia_generada")
    splicing_config = pipeline.get("splicing")
    if version_pipeline in VERSIONES_CON_RECAPTURA:
        if not isinstance(recaptura_config, dict):
            raise PerfilInvalido("perfil.pipeline.recaptura: bloque requerido en v7")
        requeridas_recaptura = {
            "modo", "revision_autorizada", "categorias_visibles",
            "timeout_ms_por_evidencia", "timeout_ms_corrida", "licencia_aprobada",
        }
        if set(recaptura_config) != requeridas_recaptura:
            raise PerfilInvalido("perfil.pipeline.recaptura: claves cerradas requeridas")
        if recaptura_config["modo"] not in ("shadow", "desactivado"):
            raise PerfilInvalido("recaptura_activa_requiere_ca10")
        if recaptura_config["revision_autorizada"] != "recaptura_fft_cpu.v1":
            raise PerfilInvalido("perfil.pipeline.recaptura.revision_autorizada inválida")
        if recaptura_config["categorias_visibles"] != [
            "moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"
        ]:
            raise PerfilInvalido("perfil.pipeline.recaptura.categorias_visibles inválidas")
        if recaptura_config["timeout_ms_por_evidencia"] != 500 or recaptura_config["timeout_ms_corrida"] != 1500:
            raise PerfilInvalido("perfil.pipeline.recaptura.presupuesto inválido")
        if recaptura_config["licencia_aprobada"] is not True:
            raise PerfilInvalido("perfil.pipeline.recaptura.licencia_aprobada requerida")
        recaptura_config = dict(recaptura_config)
    if version_pipeline in VERSIONES_CON_IA_GENERADA:
        if not isinstance(ia_generada_config, dict):
            raise PerfilInvalido("perfil.pipeline.ia_generada: bloque requerido en v8")
        requeridas_ia = {
            "modo", "servicio", "revision_autorizada", "prompt_version",
            "timeout_ms_por_evidencia", "timeout_ms_corrida",
        }
        if set(ia_generada_config) != requeridas_ia:
            raise PerfilInvalido("perfil.pipeline.ia_generada: claves cerradas requeridas")
        if ia_generada_config["modo"] not in ("shadow", "desactivado"):
            raise PerfilInvalido("ia_generada_activa_requiere_ca_futuro")
        if ia_generada_config["servicio"] != "innti-dev":
            raise PerfilInvalido("perfil.pipeline.ia_generada.servicio inválido")
        esperada_revision = (
            IA_GENERADA_REVISION_AUTORIZADA if version_pipeline == "v10"
            else IA_GENERADA_REVISION_AUTORIZADA_V1
        )
        esperado_prompt = (
            IA_GENERADA_PROMPT_VERSION if version_pipeline == "v10"
            else IA_GENERADA_PROMPT_VERSION_V1
        )
        if ia_generada_config["revision_autorizada"] != esperada_revision:
            raise PerfilInvalido("perfil.pipeline.ia_generada.revision_autorizada inválida")
        if ia_generada_config["prompt_version"] != esperado_prompt:
            raise PerfilInvalido("perfil.pipeline.ia_generada.prompt_version inválida")
        if (
            ia_generada_config["timeout_ms_por_evidencia"] != 10000
            or ia_generada_config["timeout_ms_corrida"] != 30000
        ):
            raise PerfilInvalido("perfil.pipeline.ia_generada.presupuesto inválido")
        ia_generada_config = dict(ia_generada_config)
    if version_pipeline in VERSIONES_CON_SPLICING:
        if not isinstance(splicing_config, dict):
            raise PerfilInvalido("perfil.pipeline.splicing: bloque requerido en v9")
        requeridas_splicing = {
            "modo", "revision_autorizada", "pesos_clave",
            "timeout_ms_por_evidencia", "timeout_ms_corrida",
            "indicador_agregacion", "corte_localizacion", "mapa_max_lado_px",
            "categorias_visibles",
        }
        if set(splicing_config) != requeridas_splicing:
            raise PerfilInvalido("perfil.pipeline.splicing: claves cerradas requeridas")
        if splicing_config["modo"] not in ("shadow", "desactivado"):
            raise PerfilInvalido("splicing_activo_requiere_ca10")
        if splicing_config["revision_autorizada"] != SPLICING_REVISION_AUTORIZADA:
            raise PerfilInvalido("perfil.pipeline.splicing.revision_autorizada inválida")
        if splicing_config["pesos_clave"] != SPLICING_PESOS_CLAVE:
            raise PerfilInvalido("perfil.pipeline.splicing.pesos_clave inválido")
        if (
            splicing_config["timeout_ms_por_evidencia"] != SPLICING_TIMEOUT_MS_POR_EVIDENCIA
            or splicing_config["timeout_ms_corrida"] != SPLICING_TIMEOUT_MS_CORRIDA
        ):
            raise PerfilInvalido("perfil.pipeline.splicing.presupuesto inválido")
        if splicing_config["indicador_agregacion"] != "percentil_99":
            raise PerfilInvalido("perfil.pipeline.splicing.indicador_agregacion inválido")
        if splicing_config["corte_localizacion"] != SPLICING_CORTE_LOCALIZACION:
            raise PerfilInvalido("perfil.pipeline.splicing.corte_localizacion inválido")
        if splicing_config["mapa_max_lado_px"] != SPLICING_MAPA_MAX_LADO_PX:
            raise PerfilInvalido("perfil.pipeline.splicing.mapa_max_lado_px inválido")
        categorias = splicing_config["categorias_visibles"]
        if (
            not isinstance(categorias, list)
            or not categorias
            or len(set(categorias)) != len(categorias)
            or set(categorias) - SPLICING_CATEGORIAS_VISIBLES
        ):
            raise PerfilInvalido("perfil.pipeline.splicing.categorias_visibles inválidas")
        splicing_config = dict(splicing_config)
    if "embedding_near_dup" in (fijado.get("umbrales", {}).get("senales", fijado.get("umbrales", {})) or {}) and version_pipeline == "v5":
        if not isinstance(embeddings_config, dict):
            raise PerfilInvalido("perfil.pipeline.embeddings: configuración requerida para CA5")
        for nombre in ("generacion_timeout_ms", "busqueda_timeout_ms"):
            bloque = embeddings_config.get(nombre)
            if not isinstance(bloque, dict) or set(bloque) != {"desarrollo", "produccion"}:
                raise PerfilInvalido(f"perfil.pipeline.embeddings.{nombre}: desarrollo/produccion requeridos")
            for entorno, valor in bloque.items():
                _numero_crudo(valor, f"perfil.pipeline.embeddings.{nombre}.{entorno}", entero=True, minimo=1)
        embeddings_config = {
            nombre: {entorno: int(embeddings_config[nombre][entorno]) for entorno in ("desarrollo", "produccion")}
            for nombre in ("generacion_timeout_ms", "busqueda_timeout_ms")
        }
        senal_embedding = fijado["umbrales"].get("senales", {}).get("embedding_near_dup")
        umbral_pipeline = pipeline.get("near_dup_umbral")
        umbral_senal = senal_embedding.get("umbral") if isinstance(senal_embedding, dict) else None
        if umbral_pipeline != umbral_senal:
            raise PerfilInvalido(
                "perfil: near_dup_umbral debe coincidir con el umbral de embedding_near_dup"
            )
    minimo = pipeline.get("minimo_senales")
    if not isinstance(minimo, int) or minimo < 1:
        raise PerfilInvalido("perfil.pipeline.minimo_senales: entero >= 1")
    if "familias_obligatorias" not in pipeline:
        raise PerfilInvalido("perfil.pipeline: faltan familias_obligatorias explícitas")
    obligatorias = pipeline.get("familias_obligatorias")
    if not isinstance(obligatorias, list):
        raise PerfilInvalido("perfil.pipeline.familias_obligatorias: debe ser lista")
    for fam in obligatorias:
        if fam not in FAMILIAS_VALIDAS:
            raise PerfilInvalido(f"perfil.pipeline: familia obligatoria desconocida {fam!r}")
    if version_pipeline in VERSIONES_CON_IA_GENERADA and "ia_generada" in obligatorias:
        raise PerfilInvalido(
            "perfil.pipeline.familias_obligatorias: ia_generada no puede ser obligatoria en v8"
        )
    if version_pipeline in VERSIONES_CON_IA_GENERADA and _compuerta_menciona(compuertas, "ia_generada_prob"):
        raise PerfilInvalido(
            "perfil.pipeline.compuertas: ia_generada_prob no puede abrir/cerrar etapa en v8"
        )
    if version_pipeline in VERSIONES_CON_SPLICING:
        # La compuerta forense solo puede abrirse por sospecha previa de similitud.
        # Las señales shadow crudas (ia_generada_prob, moire_fft) nunca participan.
        # La clave del perfil decide la forma admitida de la compuerta: los
        # perfiles de la allowlist la llevan amplia (clave ausente); el resto
        # mantiene la exigencia exacta de una cláusula near-dup.
        if "splicing" in obligatorias:
            raise PerfilInvalido(
                "perfil.pipeline.familias_obligatorias: splicing no puede ser obligatoria en v9"
            )
        if _compuerta_menciona(compuertas, "moire_fft"):
            raise PerfilInvalido(
                "perfil.pipeline.compuertas: moire_fft no puede abrir/cerrar etapa en v9"
            )
        if fijado.get("clave") in COMPUERTA_AMPLIA_PERMITIDA:
            if "splicing" in compuertas:
                raise PerfilInvalido(
                    "perfil.pipeline.compuertas.splicing: el perfil amplio exige "
                    "la clave ausente (compuerta incondicional)"
                )
        else:
            compuerta_splicing = compuertas.get("splicing")
            clausulas = _clausulas_compuerta(compuerta_splicing)
            near_dup_pipeline = pipeline.get("near_dup_umbral")
            if (
                clausulas is None
                or len(clausulas) != 1
                or clausulas[0].get("clave") != "embedding_near_dup"
                or clausulas[0].get("operador") != "gte"
                or clausulas[0].get("valor") != near_dup_pipeline
            ):
                raise PerfilInvalido(
                    "perfil.pipeline.compuertas.splicing: exactamente "
                    "embedding_near_dup gte near_dup_umbral"
                )

    pesos = _exigir(fijado.get("pesos"), "perfil: faltan pesos")
    familias = _exigir(pesos.get("familias"), "perfil.pesos: faltan familias")
    if not isinstance(familias, dict) or not familias:
        raise PerfilInvalido("perfil.pesos.familias: objeto no vacío")
    pesos_familias: dict[str, float] = {}
    pesos_intra: dict[str, dict[str, float]] = {}
    for fam, bloque in familias.items():
        if fam not in FAMILIAS_VALIDAS:
            raise PerfilInvalido(f"perfil.pesos: familia desconocida {fam!r}")
        if not isinstance(bloque, dict):
            raise PerfilInvalido(f"perfil.pesos.{fam}: debe ser objeto")
        peso_fam = bloque.get("peso")
        senales = bloque.get("senales")
        if not isinstance(peso_fam, (int, float)) or not 0 <= peso_fam <= 1:
            raise PerfilInvalido(f"perfil.pesos.{fam}.peso: 0..1")
        if not isinstance(senales, dict) or not senales:
            raise PerfilInvalido(f"perfil.pesos.{fam}.senales: objeto no vacío")
        suma_intra = 0.0
        intra: dict[str, float] = {}
        for clave, peso in senales.items():
            try:
                validar_clave_senal(clave)
            except Exception as exc:
                raise PerfilInvalido(f"perfil.pesos.{fam}: {exc}") from exc
            if not isinstance(peso, (int, float)) or not 0 <= peso <= 1:
                raise PerfilInvalido(f"perfil.pesos.{fam}.{clave}: 0..1")
            intra[clave] = float(peso)
            suma_intra += float(peso)
        if abs(suma_intra - 1.0) > 0.001:
            raise PerfilInvalido(
                f"perfil.pesos.{fam}: intra-familia suma {suma_intra:.4f}, debe ser 1.00"
            )
        pesos_familias[fam] = float(peso_fam)
        pesos_intra[fam] = intra
    suma_familias = sum(pesos_familias.values())
    if abs(suma_familias - 1.0) > 0.001:
        raise PerfilInvalido(
            f"perfil.pesos: familias suman {suma_familias:.4f}, deben sumar 1.00"
        )
    # Informativa pesa 0 y nunca veta (se verifica veto en umbrales).
    if "calidad" in pesos_familias and pesos_familias["calidad"] != 0:
        raise PerfilInvalido("perfil.pesos: familia informativa 'calidad' debe pesar 0")

    umbrales_raw = _exigir(fijado.get("umbrales"), "perfil: faltan umbrales")
    senales_cfg = umbrales_raw.get("senales", umbrales_raw) if isinstance(umbrales_raw, dict) else None
    if not isinstance(senales_cfg, dict) or not senales_cfg:
        raise PerfilInvalido("perfil.umbrales.senales: objeto no vacío")
    umbrales: dict[str, dict[str, Any]] = {}
    for clave, cfg in senales_cfg.items():
        try:
            validar_clave_senal(clave)
        except Exception as exc:
            raise PerfilInvalido(f"perfil.umbrales: {exc}") from exc
        if not isinstance(cfg, dict):
            raise PerfilInvalido(f"perfil.umbrales.{clave}: debe ser objeto")
        normalizacion = cfg.get("normalizacion")
        if normalizacion not in ("rampa", "escalon", "identidad"):
            raise PerfilInvalido(f"perfil.umbrales.{clave}: normalizacion inválida")
        if "params" not in cfg:
            raise PerfilInvalido(f"perfil.umbrales.{clave}: falta params explícito")
        params = cfg.get("params")
        if not isinstance(params, dict):
            raise PerfilInvalido(f"perfil.umbrales.{clave}.params: debe ser objeto")
        if normalizacion == "rampa" and (
            "v_bueno" not in params or "v_malo" not in params
        ):
            raise PerfilInvalido(f"perfil.umbrales.{clave}: rampa exige v_bueno/v_malo")
        if normalizacion == "rampa":
            for nombre in ("v_bueno", "v_malo"):
                valor = params[nombre]
                if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(float(valor)):
                    raise PerfilInvalido(f"perfil.umbrales.{clave}.params.{nombre}: número finito")
            if float(params["v_bueno"]) == float(params["v_malo"]):
                raise PerfilInvalido(f"perfil.umbrales.{clave}: rampa degenerada")
        if normalizacion == "escalon" and not {
            "p_verdadero",
            "p_falso",
            "p_nulo",
        } <= set(params):
            raise PerfilInvalido(f"perfil.umbrales.{clave}: escalon exige p_v/p_f/p_n")
        if normalizacion == "escalon":
            for nombre in ("p_verdadero", "p_falso", "p_nulo"):
                valor = params[nombre]
                if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not 0 <= float(valor) <= 100:
                    raise PerfilInvalido(f"perfil.umbrales.{clave}.params.{nombre}: 0..100")
        if normalizacion == "identidad" and params:
            raise PerfilInvalido(f"perfil.umbrales.{clave}.params: identidad no acepta parámetros")
        veto = cfg.get("veto")
        if veto is not None:
            if not isinstance(veto, dict):
                raise PerfilInvalido(f"perfil.umbrales.{clave}.veto: debe ser objeto o null")
            for req in ("valor", "operador", "tope_score"):
                if req not in veto:
                    raise PerfilInvalido(f"perfil.umbrales.{clave}.veto: falta {req}")
            if veto["operador"] not in ("gte", "lte"):
                raise PerfilInvalido(f"perfil.umbrales.{clave}.veto: operador gte|lte")
            tope = veto["tope_score"]
            if not isinstance(tope, int) or not 0 <= tope <= 100:
                raise PerfilInvalido(f"perfil.umbrales.{clave}.veto: tope 0..100")
        familia = _exigir(
            cfg.get("familia"), f"perfil.umbrales.{clave}: falta familia explícita"
        )
        politica = _exigir(
            cfg.get("politica"), f"perfil.umbrales.{clave}: falta politica explícita"
        )
        if familia not in FAMILIAS_VALIDAS:
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: familia desconocida {familia!r}"
            )
        if politica not in (
            "bloqueante",
            "degradante",
            "informativa",
        ):
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: politica debe ser bloqueante|degradante|informativa"
            )
        if version_pipeline == "v7" and clave == "moire_fft" and politica == "bloqueante":
            raise PerfilInvalido(
                "perfil.umbrales.moire_fft: shadow v7 requiere política no bloqueante"
            )
        if version_pipeline in VERSIONES_CON_IA_GENERADA and clave == "ia_generada_prob" and politica == "bloqueante":
            raise PerfilInvalido(
                "perfil.umbrales.ia_generada_prob: shadow v8 requiere política no bloqueante"
            )
        if version_pipeline in VERSIONES_CON_SPLICING and clave in ("splicing_prob", "trufor_prob") and politica == "bloqueante":
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: shadow v9 requiere política no bloqueante"
            )
        umbral = cfg.get("umbral")
        if umbral is not None and (isinstance(umbral, bool) or not isinstance(umbral, (int, float)) or not math.isfinite(float(umbral))):
            raise PerfilInvalido(f"perfil.umbrales.{clave}.umbral: null o número finito")
        umbrales[clave] = {
            "normalizacion": normalizacion,
            "params": params,
            "umbral": float(umbral) if umbral is not None else None,
            "veto": veto,
            "familia": familia,
            "politica": politica,
        }

    bandas = _exigir(fijado.get("bandas"), "perfil: faltan bandas")
    try:
        bajo = float(_exigir(bandas.get("umbral_bajo"), "perfil.bandas: falta umbral_bajo"))
        alto = float(_exigir(bandas.get("umbral_alto"), "perfil.bandas: falta umbral_alto"))
    except PerfilInvalido:
        raise
    except Exception as exc:
        raise PerfilInvalido(f"perfil.bandas: {exc}") from exc
    if not 0 <= bajo <= 100 or not 0 <= alto <= 100 or not alto > bajo:
        raise PerfilInvalido("perfil.bandas: umbral_alto debe ser > umbral_bajo")

    # Gobierno de vetos: el tope siempre por debajo del umbral que fuerza.
    for clave, cfg in umbrales.items():
        veto = cfg.get("veto")
        politica = cfg.get("politica")
        familia = cfg.get("familia")
        if clave == "phash_dup" and politica == "informativa" and (
            pesos_familias.get(familia, 0.0)
            * pesos_intra.get(familia, {}).get(clave, 0.0)
        ) > 0:
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: informativa debe tener peso nominal 0"
            )
        if veto is None:
            continue
        tope = veto["tope_score"]
        if politica == "bloqueante" and not tope < bajo:
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: bloqueante con tope {tope} debe ser < umbral_bajo {bajo}"
            )
        # A non-blocking policy is authoritative over any legacy veto payload
        # still present in a shared thresholds configuration. The scorer ignores
        # that veto; only a blocking policy may constrain the score floor.
        if politica != "bloqueante":
            if tope < bajo and not (version_pipeline == "v7" and clave == "moire_fft"):
                raise PerfilInvalido(
                    f"perfil.umbrales.{clave}: veto no bloqueante con tope {tope} "
                    f"no puede forzar descarte bajo umbral_bajo {bajo}"
                )
            continue
        if cfg.get("familia") == "calidad" or politica == "informativa":
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: informativa nunca veta"
            )

    regla = _exigir(fijado.get("regla_agregacion"), "perfil: falta regla_agregacion")
    metodo = regla.get("metodo")
    if metodo != METODO_AGREGACION:
        raise PerfilInvalido(
            f"perfil.regla_agregacion.metodo debe ser {METODO_AGREGACION}, no {metodo!r}"
        )
    try:
        div_max = float(_exigir(regla.get("divergencia_max_puntos"), "perfil: falta divergencia_max"))
        conf_min = float(_exigir(regla.get("confianza_minima_veto"), "perfil: falta confianza_minima"))
    except PerfilInvalido:
        raise
    except Exception as exc:
        raise PerfilInvalido(f"perfil.regla_agregacion: {exc}") from exc
    if not 0 <= div_max <= 100:
        raise PerfilInvalido("perfil.regla_agregacion.divergencia_max_puntos: 0..100")
    if not 0 <= conf_min <= 1:
        raise PerfilInvalido("perfil.regla_agregacion.confianza_minima_veto: 0..1")

    # Modelos por etapa: forma real de `perfil_por_id` es `modelos` (array de
    # {etapa, modelo_id, ...}); también se acepta `modelos_por_etapa` (dict).
    # Ambas son explícitas: ninguna tiene default oculto.
    #
    # Nuevo contrato: cada elemento se convierte en `ProductorDeclaracion` con
    # identidad propia (`productor_id`), y se acumula en `productores_por_etapa`
    # permitiendo múltiples productores por etapa. Una señal pertenece a un
    # único productor: la colisión sin regla de combinación se rechaza en
    # `validar_propiedad_senales` (PerfilInvalido).
    productores_por_etapa_dict: dict[str, list[ProductorDeclaracion]] = {}
    perfil_rpc_con_claves = False

    def _senales_para_etapa(etapa: str, umbrales_map: dict[str, dict[str, Any]]) -> tuple[str, ...]:
        return tuple(
            clave
            for clave in _SENALES_POR_ETAPA_CANONICA.get(etapa, ())
            if clave in umbrales_map
            and clave not in SENALES_DETERMINISTICAS_PREEVALUADAS
        )

    def _senales_para_modelo(
        item: dict[str, Any], etapa: str
    ) -> tuple[str, ...]:
        senales_raw = item.get("senales_esperadas")
        clave_modelo = item.get("clave")
        if (
            senales_raw is not None
            and (senales_raw or clave_modelo not in SENALES_POR_MODELO_CLAVE)
        ):
            if not isinstance(senales_raw, (list, tuple)):
                raise PerfilInvalido("perfil.modelos.senales_esperadas: lista o tupla")
            senales = tuple(str(senal) for senal in senales_raw)
        elif clave_modelo in MODELOS_VLM_INNTI:
            # El VLM innti se declara igual en `deteccion` y `clasificacion_vlm`:
            # solo la primera es dueña de una señal. La segunda no produce
            # mediciones (persiste la clasificación por otra vía).
            candidatas = SENALES_VLM_INNTI_POR_ETAPA.get(etapa, ())
            senales = tuple(senal for senal in candidatas if senal in umbrales)
        elif isinstance(clave_modelo, str) and clave_modelo in SENALES_POR_MODELO_CLAVE:
            # DINOv2 aparece tanto en `duplicados` (produce la señal) como
            # en `embeddings` (persiste el vector); solo la primera fila es
            # dueña de `embedding_near_dup`. Aceptamos las dos claves
            # publicadas históricamente para el mismo productor.
            candidatas = (
                ()
                if clave_modelo in {
                    "embedding-dinov2-base",
                    "embedding-dinov2-base-f9e44c8",
                }
                and etapa == "embeddings"
                else SENALES_POR_MODELO_CLAVE[clave_modelo]
            )
            senales = tuple(senal for senal in candidatas if senal in umbrales)
        else:
            # Compatibilidad para fixtures/perfiles previos al RPC enriquecido.
            # El fallback es por etapa exacta, nunca por familia.
            senales = _senales_para_etapa(etapa, umbrales)
        colision = set(senales) & SENALES_DETERMINISTICAS_PREEVALUADAS
        if colision:
            raise PerfilInvalido(
                "perfil.modelos: señales determinísticas preevaluadas no pueden "
                f"pertenecer a productores: {sorted(colision)}"
            )
        return senales

    if "modelos_por_etapa" in fijado and fijado.get("modelos_por_etapa") is not None:
        bruto_modelos = fijado.get("modelos_por_etapa")
        if not isinstance(bruto_modelos, dict):
            raise PerfilInvalido("perfil.modelos_por_etapa: debe ser objeto")
        for etapa, modelo_id in bruto_modelos.items():
            if etapa not in ETAPAS_VALIDAS:
                raise PerfilInvalido(
                    f"perfil.modelos_por_etapa: etapa {etapa!r} desconocida"
                )
            if not isinstance(modelo_id, str):
                raise PerfilInvalido(
                    f"perfil.modelos_por_etapa[{etapa}]: modelo_id debe ser string"
                )
            productores_por_etapa_dict.setdefault(etapa, []).append(
                ProductorDeclaracion(
                    productor_id=f"{etapa}_{modelo_id}",
                    modelo_id=modelo_id,
                    modelo_clave=None,
                    senales_esperadas=_senales_para_etapa(etapa, umbrales),
                    timeout_ms=None,
                    insumos=(),
                )
            )
    elif "modelos" in fijado and fijado.get("modelos") is not None:
        bruto_lista = fijado.get("modelos")
        if not isinstance(bruto_lista, list):
            raise PerfilInvalido("perfil.modelos: debe ser array de {etapa, modelo_id}")
        perfil_rpc_con_claves = bool(bruto_lista) and all(
            isinstance(item, dict) and isinstance(item.get("clave"), str)
            for item in bruto_lista
        )
        for index, item in enumerate(bruto_lista):
            if not isinstance(item, dict):
                raise PerfilInvalido(f"perfil.modelos[{index}]: debe ser objeto")
            etapa = item.get("etapa")
            modelo_id = item.get("modelo_id")
            if not isinstance(etapa, str) or etapa not in ETAPAS_VALIDAS:
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].etapa: debe ser etapa válida"
                )
            if not isinstance(modelo_id, str):
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].modelo_id: debe ser string"
                )
            productor_id = item.get("productor_id") or f"{etapa}_{modelo_id}_{index}"
            if not isinstance(productor_id, str) or not productor_id.strip():
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].productor_id: string no vacío"
                )
            senales = _senales_para_modelo(item, etapa)
            modelo_clave = item.get("clave")
            if version_pipeline == "v7" and etapa == "recaptura":
                if modelo_clave != "recaptura-qtpillo-fft-v1":
                    raise PerfilInvalido(
                        "perfil.modelos.recaptura: modelo_clave debe ser recaptura-qtpillo-fft-v1"
                    )
                try:
                    validar_uuid(modelo_id, "perfil.modelos.recaptura.modelo_id")
                except Exception as exc:
                    raise PerfilInvalido(
                        "perfil.modelos.recaptura.modelo_id debe ser UUID"
                    ) from exc
            if version_pipeline == "v8" and etapa == "ia_generada":
                if modelo_clave != "innti-dev":
                    raise PerfilInvalido(
                        "perfil.modelos.ia_generada: modelo_clave debe ser innti-dev"
                    )
                try:
                    validar_uuid(modelo_id, "perfil.modelos.ia_generada.modelo_id")
                except Exception as exc:
                    raise PerfilInvalido(
                        "perfil.modelos.ia_generada.modelo_id debe ser UUID"
                    ) from exc
            timeout_raw = item.get("timeout_ms")
            if timeout_raw is not None and not isinstance(timeout_raw, int):
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].timeout_ms: entero o null"
                )
            insumos_raw = item.get("insumos", ()) or ()
            if not isinstance(insumos_raw, (list, tuple)):
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].insumos: lista o tupla"
                )
            # The SQL projection appends an object to the JSON inputs array.
            # Keep only authorized string inputs and recover timeout metadata
            # without changing the protected RPC shape.
            metadata = [valor for valor in insumos_raw if isinstance(valor, dict)]
            if metadata:
                if any(set(valor) - {"timeout_ms"} for valor in metadata):
                    raise PerfilInvalido(
                        f"perfil.modelos[{index}].insumos: metadatos no autorizados"
                    )
                timeout_values = [valor["timeout_ms"] for valor in metadata if "timeout_ms" in valor]
                if timeout_raw is None and timeout_values:
                    if any(not isinstance(valor, int) for valor in timeout_values):
                        raise PerfilInvalido(
                            f"perfil.modelos[{index}].timeout_ms: entero o null"
                        )
                    if len(set(timeout_values)) != 1:
                        raise PerfilInvalido(
                            f"perfil.modelos[{index}].timeout_ms: metadatos inconsistentes"
                        )
                    timeout_raw = timeout_values[0]
                insumos_raw = tuple(valor for valor in insumos_raw if isinstance(valor, str))
            productores_por_etapa_dict.setdefault(etapa, []).append(
                ProductorDeclaracion(
                    productor_id=productor_id,
                    modelo_id=modelo_id,
                    modelo_clave=modelo_clave,
                    senales_esperadas=senales,
                    timeout_ms=timeout_raw,
                    insumos=tuple(str(i) for i in insumos_raw),
                    revision_modelo=item.get("version") if isinstance(item.get("version"), str) else None,
                )
            )
    else:
        raise PerfilInvalido(
            "perfil: faltan modelos explícitos (modelos_por_etapa o modelos)"
        )

    # Validar propiedad de señales entre productores de la misma etapa.
    if productores_por_etapa_dict:
        validar_propiedad_senales(
            {
                etapa: list(prods)
                for etapa, prods in productores_por_etapa_dict.items()
            }
        )

    # Ownership global: cada señal de inferencia declarada por el perfil tiene
    # exactamente un productor. Las determinísticas no participan de este mapa.
    propietarios: dict[str, list[str]] = {}
    for prods in productores_por_etapa_dict.values():
        for prod in prods:
            for senal in prod.senales_esperadas:
                propietarios.setdefault(senal, []).append(prod.productor_id)
    # Los perfiles anteriores al pipeline v6 pueden mencionar la etapa
    # `contexto` sin declarar todavía el productor geotemporal del reporte. El ownership estricto
    # de sus tres señales solo aplica al perfil que activa ese pipeline.
    requeridas = {
        senal
        for senal in set(umbrales) & SENALES_REQUIEREN_PRODUCTOR
        if version_pipeline == "v6" or senal not in {
            "hora_vs_sol",
            "clima_coherente",
            "osm_coherente",
        }
        if any(
            senal in senales_etapa and etapa in etapas
            for etapa, senales_etapa in _SENALES_POR_ETAPA_CANONICA.items()
        )
    }
    faltantes = sorted(requeridas - set(propietarios))
    ambiguas = {
        senal: ids for senal, ids in propietarios.items() if len(set(ids)) != 1
    }
    if faltantes and perfil_rpc_con_claves:
        raise PerfilInvalido(
            f"perfil: señales sin productor canónico: {faltantes}"
        )
    if ambiguas:
        raise PerfilInvalido(
            f"perfil: ownership ambiguo de señales: {ambiguas}"
        )

    productores_por_etapa = {
        etapa: tuple(prods)
        for etapa, prods in productores_por_etapa_dict.items()
    }

    if "calibrado" not in fijado:
        raise PerfilInvalido("perfil: falta calibrado explícito")
    calibrado = fijado.get("calibrado")
    if not isinstance(calibrado, bool):
        raise PerfilInvalido("perfil.calibrado: debe ser booleano")

    # Historical profiles already carrying the legacy pHash signal retain the
    # explicit near-duplicate controls. The new structured candidate window
    # and limit are required only when CA4's SHA signal is present.
    requiere_operativos = "sha256_dup" in umbrales or "phash_dup" in umbrales
    requiere_ca4 = "sha256_dup" in umbrales
    near_dup: float | None = None
    phash_max: int | None = None
    ventana_dias: int | None = None
    limite_candidatos: int | None = None
    if requiere_operativos:
        for campo in ("near_dup_umbral", "phash_hamming_max"):
            if campo not in pipeline:
                raise PerfilInvalido(f"perfil.pipeline: falta {campo} para duplicados")
        try:
            near_dup = float(pipeline["near_dup_umbral"])
            phash_max = int(pipeline["phash_hamming_max"])
        except Exception as exc:
            raise PerfilInvalido(f"perfil.pipeline: umbrales de duplicado inválidos ({exc})") from exc
        if not 0 <= near_dup <= 1:
            raise PerfilInvalido("perfil.pipeline.near_dup_umbral: 0..1")
        if not 0 <= phash_max <= 64:
            raise PerfilInvalido("perfil.pipeline.phash_hamming_max: 0..64")
        if requiere_ca4 and "duplicados_ventana_dias" not in pipeline:
            raise PerfilInvalido("perfil.pipeline: falta duplicados_ventana_dias para sha256_dup")
        if requiere_ca4 and "duplicados_limite_candidatos" not in pipeline:
            raise PerfilInvalido("perfil.pipeline: falta duplicados_limite_candidatos para sha256_dup")
        ventana_dias = pipeline.get("duplicados_ventana_dias")
        limite_candidatos = pipeline.get("duplicados_limite_candidatos")
    else:
        if "near_dup_umbral" in pipeline:
            near_dup = float(pipeline["near_dup_umbral"])
        if "phash_hamming_max" in pipeline:
            phash_max = int(pipeline["phash_hamming_max"])

    # Toda señal con peso nominal > 0 debe tener umbral declarado.
    for fam, intra in pesos_intra.items():
        for clave in intra:
            if clave not in umbrales:
                raise PerfilInvalido(
                    f"perfil: señal {clave!r} con peso pero sin umbral declarado"
                )

    # Configuración de captura determinística
    # Si el perfil declara señales de captura (captura_en_vivo, precision_gps, hash_coincide),
    # debe tener pipeline.captura con clientes_compatibles y bandas_precision_gps.
    senales_captura = {"captura_en_vivo", "precision_gps", "hash_coincide"}
    senales_perfil = set(umbrales.keys())
    requiere_captura = bool(senales_captura & senales_perfil)

    captura_config: Optional[ConfiguracionCaptura] = None

    if requiere_captura:
        # El perfil tiene señales de captura, exigir configuración
        if "captura" not in pipeline:
            raise PerfilInvalido(
                "perfil.pipeline: falta configuración 'captura' para señales "
                f"{sorted(senales_captura & senales_perfil)}"
            )
        captura_raw = pipeline.get("captura")
        if not isinstance(captura_raw, dict):
            raise PerfilInvalido("perfil.pipeline.captura: debe ser objeto")

        # Validar y construir ConfiguracionCaptura
        clientes_raw = captura_raw.get("clientes_compatibles")
        if not isinstance(clientes_raw, list) or not clientes_raw:
            raise PerfilInvalido("perfil.pipeline.captura.clientes_compatibles: lista no vacía")

        bandas_raw = captura_raw.get("bandas_precision_gps")
        if not isinstance(bandas_raw, list) or not bandas_raw:
            raise PerfilInvalido("perfil.pipeline.captura.bandas_precision_gps: lista no vacía")

        for index, cliente in enumerate(clientes_raw):
            if not isinstance(cliente, str):
                raise PerfilInvalido(
                    f"perfil.pipeline.captura.clientes_compatibles[{index}]: string sin coerción"
                )
        for index, banda in enumerate(bandas_raw):
            if not isinstance(banda, dict):
                raise PerfilInvalido(
                    f"perfil.pipeline.captura.bandas_precision_gps[{index}]: objeto"
                )
            if not isinstance(banda.get("nombre"), str):
                raise PerfilInvalido(
                    f"perfil.pipeline.captura.bandas_precision_gps[{index}].nombre: string sin coerción"
                )
            _numero_crudo(
                banda.get("max_m"),
                f"perfil.pipeline.captura.bandas_precision_gps[{index}].max_m",
                minimo=0,
            )

        try:
            from .contratos import BandaPrecisionGPS
            bandas = tuple(
                BandaPrecisionGPS(nombre=b["nombre"], max_m=b["max_m"])
                for b in bandas_raw
            )
            captura_config = ConfiguracionCaptura(
                clientes_compatibles=tuple(clientes_raw),
                bandas_precision_gps=bandas,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise PerfilInvalido(f"perfil.pipeline.captura: {exc}") from exc

    return PerfilEjecucion(
        perfil_id=perfil_id,
        # Older in-memory fixtures predate the SQL RPC's contractual clave;
        # production rows always carry it and preserve it here.
        clave=str(fijado.get("clave") or "perfil-0000-00-v1"),
        pipeline_etapas=tuple(etapas),
        compuertas=dict(compuertas),
        minimo_senales=int(minimo),
        familias_obligatorias=tuple(obligatorias),
        pesos_familias=pesos_familias,
        pesos_intra=pesos_intra,
        umbrales=umbrales,
        umbral_bajo=bajo,
        umbral_alto=alto,
        metodo_agregacion=metodo,
        divergencia_max_puntos=div_max,
        confianza_minima_veto=conf_min,
        productores_por_etapa=productores_por_etapa,
        calibrado=calibrado,
        near_dup_umbral=near_dup,
        phash_hamming_max=phash_max,
        duplicados_ventana_dias=ventana_dias,
        duplicados_limite_candidatos=limite_candidatos,
        embeddings=embeddings_config,
        captura=captura_config,
        recaptura=recaptura_config,
        ia_generada=ia_generada_config,
        splicing=splicing_config,
    )


def verificar_version_toml(version: str) -> str:
    """Documenta el gate de versión: scaffolding 0.0.0 → sin bump en este CA."""
    if version != "0.0.0":
        raise PerfilInvalido(f"versión inesperada de scaffolding: {version!r}")
    return version


__all__ = ["PerfilEjecucion", "cargar_perfil", "verificar_version_toml"]
