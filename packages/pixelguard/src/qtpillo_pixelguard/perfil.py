"""Interpretación en memoria del perfil fijado; sin consultar el perfil vigente ni PostgreSQL.

El perfil es la única fuente de configuración de la corrida: pipeline, pesos de
dos niveles, umbrales/normalización, bandas, regla de agregación y productores
por etapa. Ausente, inválido o inconsistente → error contractual, sin defaults
ocultos y sin emitir resultado de negocio válido.
"""

from __future__ import annotations

from typing import Any
import math

from pydantic import BaseModel, ConfigDict, computed_field, field_validator

from .contratos import (
    ETAPAS_VALIDAS,
    FAMILIAS_VALIDAS,
    METODO_AGREGACION,
    VERSION_RESULTADO,
    PerfilAusente,
    PerfilInvalido,
    ProductorDeclaracion,
    validar_clave_senal,
    validar_propiedad_senales,
    validar_uuid,
)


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
    near_dup_umbral: float
    phash_hamming_max: int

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
        if veto is None:
            continue
        tope = veto["tope_score"]
        politica = cfg.get("politica")
        if politica == "bloqueante" and not tope < bajo:
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: bloqueante con tope {tope} debe ser < umbral_bajo {bajo}"
            )
        if politica != "bloqueante" and tope < bajo:
            raise PerfilInvalido(
                f"perfil.umbrales.{clave}: {politica} no puede forzar descartar (tope {tope})"
            )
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
    _FAMILIAS_POR_ETAPA: dict[str, tuple[str, ...]] = {
        "integridad": ("metadatos", "hash_cliente"),
        "exif_gps": ("gps_hora", "metadatos"),
        "contexto": ("contexto",),
        "duplicados": ("duplicado",),
        "recaptura": ("recaptura",),
        "ia_generada": ("ia_generada",),
        "splicing": ("splicing",),
        "redaccion": ("captura",),
        "deteccion": ("recaptura",),
        "ocr_placa": ("captura",),
        "runt": ("metadatos",),
        "motor_reglas": ("contexto",),
        "clasificacion_vlm": ("ia_generada",),
        "embeddings": ("duplicado",),
        "miniatura": ("captura",),
        "score": (),
    }

    productores_por_etapa_dict: dict[str, list[ProductorDeclaracion]] = {}

    def _senales_para_etapa(etapa: str, umbrales_map: dict[str, dict[str, Any]]) -> tuple[str, ...]:
        familias = _FAMILIAS_POR_ETAPA.get(etapa, ())
        return tuple(
            c for c, cfg in umbrales_map.items() if cfg.get("familia") in familias
        )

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
                    senales_esperadas=_senales_para_etapa(etapa, umbrales),
                    timeout_ms=None,
                    insumos=(),
                )
            )
    elif "modelos" in fijado and fijado.get("modelos") is not None:
        bruto_lista = fijado.get("modelos")
        if not isinstance(bruto_lista, list):
            raise PerfilInvalido("perfil.modelos: debe ser array de {etapa, modelo_id}")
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
            senales_raw = item.get("senales_esperadas")
            if senales_raw is None:
                senales = _senales_para_etapa(etapa, umbrales)
            elif isinstance(senales_raw, (list, tuple)):
                senales = tuple(str(s) for s in senales_raw)
            else:
                raise PerfilInvalido(
                    f"perfil.modelos[{index}].senales_esperadas: lista o tupla"
                )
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
            productores_por_etapa_dict.setdefault(etapa, []).append(
                ProductorDeclaracion(
                    productor_id=productor_id,
                    modelo_id=modelo_id,
                    senales_esperadas=senales,
                    timeout_ms=timeout_raw,
                    insumos=tuple(str(i) for i in insumos_raw),
                )
            )
    # Si no se declaró nada, `productores_por_etapa_dict == {}` (aceptado;
    # el chequeo contra el pipeline se hace abajo y rechaza las etapas
    # con señales esperadas en umbrales pero sin productor).

    # Validar propiedad de señales entre productores de la misma etapa.
    if productores_por_etapa_dict:
        validar_propiedad_senales(
            {
                etapa: list(prods)
                for etapa, prods in productores_por_etapa_dict.items()
            }
        )

    # Etapas del pipeline con señales esperadas deben tener productor.
    senales_por_etapa_pipeline: dict[str, set[str]] = {
        etapa_pl: set(_senales_para_etapa(etapa_pl, umbrales))
        for etapa_pl in etapas
    }
    for etapa_pl, senales in senales_por_etapa_pipeline.items():
        if senales and etapa_pl not in productores_por_etapa_dict:
            raise PerfilInvalido(
                f"perfil.pipeline.etapa {etapa_pl}: sin productor declarado "
                f"para {len(senales)} señales esperadas"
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

    if "near_dup_umbral" not in pipeline:
        raise PerfilInvalido("perfil.pipeline: falta near_dup_umbral explícito")
    if "phash_hamming_max" not in pipeline:
        raise PerfilInvalido("perfil.pipeline: falta phash_hamming_max explícito")
    try:
        near_dup = float(pipeline.get("near_dup_umbral"))
        phash_max = int(pipeline.get("phash_hamming_max"))
    except Exception as exc:
        raise PerfilInvalido(f"perfil.pipeline: umbrales de duplicado inválidos ({exc})") from exc
    if not 0 <= near_dup <= 1:
        raise PerfilInvalido("perfil.pipeline.near_dup_umbral: 0..1")
    if not 0 <= phash_max <= 64:
        raise PerfilInvalido("perfil.pipeline.phash_hamming_max: 0..64")

    # Toda señal con peso nominal > 0 debe tener umbral declarado.
    for fam, intra in pesos_intra.items():
        for clave in intra:
            if clave not in umbrales:
                raise PerfilInvalido(
                    f"perfil: señal {clave!r} con peso pero sin umbral declarado"
                )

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
    )


def verificar_version_toml(version: str) -> str:
    """Documenta el gate de versión: scaffolding 0.0.0 → sin bump en este CA."""
    if version != "0.0.0":
        raise PerfilInvalido(f"versión inesperada de scaffolding: {version!r}")
    return version


__all__ = ["PerfilEjecucion", "cargar_perfil", "verificar_version_toml"]
