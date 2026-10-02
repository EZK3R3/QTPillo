"""Puente del worker hacia NeuralMask/EgoBlur.

Este módulo es deliberadamente un adaptador: NeuralMask produce las derivadas,
Storage las confirma y el resultado que vuelve a la orquestación no contiene
bytes. OCR es opt-in y recibe el recorte efímero que prepara NeuralMask.
"""

from __future__ import annotations

from typing import Any, Callable

from neuralmask.pipeline import procesar_imagen
from neuralmask.redaccion import (
    NeuralMaskError,
    _bbox_valida,
    clave_modelo,
    log_neuralmask,
)

#: Claves del DTO de artefacto de `resultado_antifraude.v1`.
#: El esquema declara `additionalProperties:false`: cualquier clave fuera de
#: este conjunto (p. ej. el `id` de la fila de `public.evidencias`) invalida el
#: resultado. Espeja `validar_artefacto` de `adaptadores/storage`.
CLAVES_ARTEFACTO_CONTRACTUAL = frozenset({
    "evidencia_id", "tipo", "ruta_storage", "sha256", "mime",
    "tamano_bytes", "ancho_px", "alto_px", "modelo_id",
    "regiones_redactadas",
})


def _invocar(resolved: Any, *args: Any) -> Any:
    return resolved(*args) if callable(resolved) else resolved


def _artefacto_contractual(artefacto: dict[str, Any]) -> dict[str, Any]:
    """Retira del artefacto las claves internas de persistencia.

    `registrar_derivada` devuelve la fila + `id`; ese `id` es interno y no
    puede viajar en `salida["artefactos"]`, que valida contra
    `resultado_antifraude.v1` (`additionalProperties:false`). Si un artefacto
    ya trae solo claves contractuales, se devuelve sin cambios.
    """
    return {
        clave: valor for clave, valor in artefacto.items()
        if clave in CLAVES_ARTEFACTO_CONTRACTUAL
    }


#: Motivos codificados del desenlace de la lectura de placa (CA §desenlace).
#: Nunca contienen placa, ubicación, bytes, URLs ni credenciales.
MOTIVO_FALLO_TRANSITORIO = "proveedor_fallo_transitorio_sin_reintento"
MOTIVO_FALLO_DEFINITIVO = "proveedor_fallo_definitivo"
MOTIVO_SIN_CONSUMIDOR = "apagado_o_sin_credencial"
MOTIVO_SIN_DERIVADA = "sin_derivada"
MOTIVO_SIN_UBICACION = "sin_ubicacion"


def motivo_desde_envelope(entrega: Any) -> str | None:
    """Motivo codificado de una entrega OCR no utilizable (sin PII).

    Prioriza el motivo de diagnóstico del adaptador (`proveedor_sin_candidato`,
    `proveedor_multi_candidato`, `proveedor_confianza_insuficiente`); sin él,
    deriva del envelope (`reintentable`/`codigo`). Nunca lee texto, bbox ni bytes.
    """
    if not isinstance(entrega, dict):
        return None
    motivo = entrega.get("motivo")
    if isinstance(motivo, str) and motivo:
        return motivo
    envelope = entrega.get("envelope")
    if not isinstance(envelope, dict):
        return None
    if envelope.get("reintentable") is True:
        return MOTIVO_FALLO_TRANSITORIO
    return MOTIVO_FALLO_DEFINITIVO if envelope.get("codigo") else None


def motivo_desde_fallo(exc: Exception) -> str:
    """Motivo codificado de un fallo OCR; nunca expone mensaje ni datos.

    El adaptador re-lanza `SALIDA_INVALIDA` cuando un fallo transitorio no tiene
    cola de reintento; se conserva el código del fallo de origen (contexto
    encadenado) para que el desenlace distinga «transitorio sin reintento» de
    «definitivo». Solo lee atributos del envelope seguro.
    """
    vistos: set[int] = set()
    candidata: Any = exc
    while isinstance(candidata, BaseException) and id(candidata) not in vistos:
        vistos.add(id(candidata))
        if isinstance(candidata, NeuralMaskError):
            motivo = getattr(candidata, "motivo_proveedor", None)
            if isinstance(motivo, str) and motivo:
                return motivo
            if getattr(candidata, "reintentable", False):
                return MOTIVO_FALLO_TRANSITORIO
        candidata = getattr(candidata, "__context__", None)
    return MOTIVO_FALLO_DEFINITIVO


def _vlm_sin_intento() -> dict[str, Any]:
    """Estado del VLM cuando no hubo intento (sin consumidor o derivada reusada)."""
    return {
        "vlm_clasificacion": None,
        "vlm_detecciones": None,
        "vlm_atributos": None,
        "intento_clasificacion": "no_intentada",
        "intento_deteccion": "no_intentada",
        "intento_atributos": "no_intentada",
        "motivo_vlm_clasificacion": MOTIVO_SIN_CONSUMIDOR,
        "motivo_vlm_deteccion": MOTIVO_SIN_CONSUMIDOR,
        "motivo_vlm_atributos": MOTIVO_SIN_CONSUMIDOR,
    }


def _coordinar_vlm(
    redactada: bytes, vlm_consumidor: dict[str, Any] | None, ref_ejecucion: str,
) -> dict[str, Any]:
    """Corre el VLM post-boundary sobre la derivada redactada; fallo jamás propaga.

    Los tres prompts son independientes: clasificación, detección y atributos del
    vehículo objetivo se reportan por separado con su intento
    (`obtenida`/`sin_resultado`) y su motivo codificado. Sin consumidor no hay
    intento ni llamadas.
    """
    estado = _vlm_sin_intento()
    if vlm_consumidor is None:
        return estado
    try:
        from neuralmask.vlm_innti import procesar_vlm_objetivo

        entregas = procesar_vlm_objetivo(
            redactada,
            transport=vlm_consumidor.get("transport"),
            # El plazo real lo aplica el transporte con la fila de `modelos_ia`; aquí
            # solo viaja el que trae el consumidor, sin respaldo numérico propio.
            timeout_ms=vlm_consumidor.get("timeout_ms"),
            ref_ejecucion=ref_ejecucion,
        )
    except Exception as exc:  # noqa: BLE001 — el fallo VLM nunca tumba la corrida
        log_neuralmask(
            "pipeline:entregar_protegidas", ref_ejecucion,
            "vlm_puente_fallido clase=%s" % type(exc).__name__,
        )
        entregas = {}
    for nombre, sufijo in (
        ("vlm_clasificacion", "clasificacion"),
        ("vlm_detecciones", "deteccion"),
        ("vlm_atributos", "atributos"),
    ):
        entrega = entregas.get(nombre) if isinstance(entregas, dict) else None
        estado[nombre] = entrega
        if isinstance(entrega, dict) and entrega.get("estado") == "entregada":
            estado["intento_" + sufijo] = "obtenida"
            estado["motivo_vlm_" + sufijo] = None
        else:
            estado["intento_" + sufijo] = "sin_resultado"
            estado["motivo_vlm_" + sufijo] = (
                (motivo_desde_envelope(entrega) if isinstance(entrega, dict) else None)
                or MOTIVO_FALLO_DEFINITIVO
            )
    return estado


def coordinar_redaccion(
    evidencia_id: str,
    original_bytes: bytes,
    *,
    modelo_id: str | None = None,
    detecciones: Any = None,
    vehiculos: Any = None,
    placa_objetivo_bbox: Any = None,
    detector: Any = None,
    consultar_derivada: Callable[..., Any] | None = None,
    escribir_derivada: Callable[..., dict[str, Any]] | None = None,
    confirmar_registro: Callable[..., dict[str, Any]] | None = None,
    ocr_consumidor: dict[str, Any] | None = None,
    vlm_consumidor: dict[str, Any] | None = None,
    descargar_derivada: Callable[[str], bytes] | None = None,
    ref_ejecucion: str = "",
    marcar_derivada_verificada: Callable[[str], Any] | None = None,
) -> dict[str, Any]:
    """Ejecuta EgoBlur y confirma sus salidas antes de entregarlas.

    La función nunca devuelve la derivada completa al llamante.
    """
    modelo = modelo_id or clave_modelo()
    consultar = consultar_derivada or (lambda *_args: None)
    existente = _invocar(consultar, evidencia_id, modelo)
    if existente is not None:
        # Reuso: `neuralmask_derivada_valida()` no exige integridad_verificada_en,
        # asi que una redactada historica se reutilizaria sin marcar y el VLM no
        # correria. La fila + el objeto ya los avalo el worker al publicarla, de
        # modo que aqui se repara la marca. Fail-closed: un fallo propaga.
        if marcar_derivada_verificada is not None:
            marcar_derivada_verificada(existente)
        # Reintento de lectura sobre la derivada YA publicada: cubre la
        # devolucion de un expediente (y cualquier reproceso que reutilice la
        # derivada). Los bytes salen SIEMPRE de la derivada publicada, nunca del
        # original ni de una derivada nueva. Sin consumidor, sin bbox utilizable
        # o sin puerto de descarga no hay intento: se conserva el reuso previo
        # con el motivo de la no-intentacion.
        ocr_entrega = None
        intento_placa = "no_intentada"
        motivo_placa: str | None = MOTIVO_SIN_CONSUMIDOR
        if ocr_consumidor is not None:
            if descargar_derivada is None:
                motivo_placa = MOTIVO_SIN_DERIVADA
            elif not _bbox_valida(placa_objetivo_bbox):
                motivo_placa = MOTIVO_SIN_UBICACION
            else:
                motivo_placa = None
                try:
                    from neuralmask.ocr_placas import procesar_ocr_objetivo

                    bytes_derivada = descargar_derivada(existente)
                    ocr_entrega = procesar_ocr_objetivo(
                        bytes_derivada,
                        placa_objetivo_bbox,
                        transport=ocr_consumidor.get("transport"),
                        umbral=ocr_consumidor.get("umbral"),
                        timeout_ms=ocr_consumidor.get("timeout_ms"),
                        cola_send=ocr_consumidor.get("cola_send"),
                        ids=ocr_consumidor.get("ids"),
                        read_ct=int(ocr_consumidor.get("read_ct", 0) or 0),
                        ref_ejecucion=ref_ejecucion,
                    ).get("ocr_entrega")
                except NeuralMaskError as exc:
                    # Diagnóstico saneado: código y etapa, jamás el mensaje crudo,
                    # la placa, el token, la URL, la bbox ni los bytes.
                    log_neuralmask(
                        "pipeline:entregar_protegidas",
                        ref_ejecucion,
                        "ocr_puente_fallido codigo=%s etapa=%s"
                        % (getattr(exc, "codigo", "desconocida"),
                           getattr(exc, "etapa", None) or "ocr"),
                    )
                    ocr_entrega = None
                    motivo_placa = motivo_desde_fallo(exc)
                except Exception as exc:  # noqa: BLE001 — la descarga fallida nunca tumba la corrida
                    log_neuralmask(
                        "pipeline:entregar_protegidas",
                        ref_ejecucion,
                        "ocr_reuso_fallido clase=%s" % type(exc).__name__,
                    )
                    ocr_entrega = None
                    motivo_placa = MOTIVO_FALLO_DEFINITIVO
                intento_placa = (
                    "obtenida"
                    if isinstance(ocr_entrega, dict)
                    and ocr_entrega.get("estado") == "entregada"
                    else "sin_resultado"
                )
                if intento_placa == "sin_resultado" and motivo_placa is None:
                    motivo_placa = (
                        motivo_desde_envelope(ocr_entrega) or MOTIVO_FALLO_DEFINITIVO
                    )
        return {
            "evidencia_id": evidencia_id, "derivada_id": existente,
            "reutilizada": True, "artefactos": [], "ocr_entrega": ocr_entrega,
            "intento_placa": intento_placa, "motivo_placa": motivo_placa,
            **_vlm_sin_intento(),
        }

    meta = {}

    def publicar(tipo: str, contenido: bytes, metadata: dict[str, Any], mid: Any):
        if escribir_derivada is None:
            return {
                "sha256": __import__("hashlib").sha256(contenido).hexdigest(),
                "derivada_de": evidencia_id,
                "tamano_bytes": len(contenido),
                "id": evidencia_id,
            }
        meta.update(metadata)
        try:
            return escribir_derivada(
                evidencia_id, tipo, contenido,
                ancho_px=int(metadata.get("ancho_px", 1)),
                alto_px=int(metadata.get("alto_px", 1)), modelo_id=mid,
                regiones_redactadas=metadata.get("regiones_redactadas", []),
            )
        except TypeError:
            return escribir_derivada(evidencia_id, tipo, contenido, mid)

    def confirmar(artefacto: dict[str, Any]):
        if confirmar_registro is None:
            return artefacto
        try:
            confirmado = confirmar_registro(artefacto)
        except TypeError:
            confirmado = confirmar_registro(artefacto["ruta_storage"])
        return confirmado or artefacto

    # NeuralMask prepares the pixels, then publishes and registers them. OCR
    # is deliberately invoked only after this boundary has been confirmed.
    salida = procesar_imagen(
        original_bytes, detecciones, vehiculos, consultar_derivada=consultar,
        original_id=evidencia_id,
        modelo_id=modelo, ref_ejecucion=ref_ejecucion,
        detector=detector, placa_objetivo_bbox=placa_objetivo_bbox,
        ocr_consumidor=None,
        publicar_derivada=publicar,
        confirmar_derivada=confirmar,
    )
    redactada = salida.pop("redactada", None)
    miniatura = salida.pop("miniatura", None)
    if not redactada or not miniatura:
        raise NeuralMaskError("SALIDA_INVALIDA", False, salida.get("ref_ejecucion", ref_ejecucion))

    artefactos = salida.pop("artefactos", [])
    # La derivada solo es utilizable por el VLM cuando su integridad quedo
    # fijada. La reconciliacion objeto+fila ya paso dentro de procesar_imagen,
    # asi que se marca aqui, no en el INSERT. Fail-closed: un fallo propaga.
    # El `id` es interno de persistencia: se consume para marcar la redactada
    # y NO se propaga en `salida["artefactos"]` (el contrato es cerrado).
    if marcar_derivada_verificada is not None:
        for artefacto in artefactos:
            id_interno = artefacto.get("id")
            if artefacto.get("tipo") == "redactada" and id_interno is not None:
                marcar_derivada_verificada(id_interno)
    artefactos = [_artefacto_contractual(artefacto) for artefacto in artefactos]
    derivada_id = salida.get("derivada_id", evidencia_id)
    ocr_entrega = None
    # Resultado del intento de lectura para la fila objetivo: sin consumidor o
    # con derivada reutilizada no hubo intento; un fallo del proveedor o una
    # entrega no utilizable es «intentada sin resultado» con su motivo.
    intento_placa = "no_intentada"
    motivo_placa: str | None = MOTIVO_SIN_CONSUMIDOR
    if ocr_consumidor is not None:
        # El OCR corre SOLO aquí, post-boundary, sobre la derivada ya publicada
        # y marcada (`procesar_imagen` sigue con `ocr_consumidor=None`). Un
        # fallo del proveedor queda aislado: la redacción y el cierre siguen y
        # la lectura se reporta como no utilizable.
        motivo_placa = None
        try:
            from neuralmask.ocr_placas import procesar_ocr_objetivo

            ocr_entrega = procesar_ocr_objetivo(
                redactada,
                placa_objetivo_bbox,
                transport=ocr_consumidor.get("transport"),
                umbral=ocr_consumidor.get("umbral"),
                timeout_ms=ocr_consumidor.get("timeout_ms"),
                cola_send=ocr_consumidor.get("cola_send"),
                ids=ocr_consumidor.get("ids"),
                read_ct=int(ocr_consumidor.get("read_ct", 0) or 0),
                ref_ejecucion=salida.get("ref_ejecucion", ref_ejecucion),
            ).get("ocr_entrega")
        except NeuralMaskError as exc:
            # Diagnóstico saneado: código y etapa, jamás el mensaje crudo (puede
            # portar eco), la placa, el token, la URL o la bbox.
            log_neuralmask(
                "pipeline:entregar_protegidas",
                salida.get("ref_ejecucion", ref_ejecucion),
                "ocr_puente_fallido codigo=%s etapa=%s"
                % (getattr(exc, "codigo", "desconocida"),
                   getattr(exc, "etapa", None) or "ocr"),
            )
            ocr_entrega = None
            motivo_placa = motivo_desde_fallo(exc)
        except Exception as exc:  # noqa: BLE001 — el fallo OCR nunca tumba la corrida
            log_neuralmask(
                "pipeline:entregar_protegidas",
                salida.get("ref_ejecucion", ref_ejecucion),
                "ocr_puente_fallido clase=%s" % type(exc).__name__,
            )
            ocr_entrega = None
            motivo_placa = MOTIVO_FALLO_DEFINITIVO
        intento_placa = (
            "obtenida"
            if isinstance(ocr_entrega, dict) and ocr_entrega.get("estado") == "entregada"
            else "sin_resultado"
        )
        if intento_placa == "sin_resultado" and motivo_placa is None:
            motivo_placa = motivo_desde_envelope(ocr_entrega) or MOTIVO_FALLO_DEFINITIVO
    salida.update({
        "evidencia_id": evidencia_id, "reutilizada": False,
        "artefactos": artefactos, "derivada_id": derivada_id,
        "ocr_entrega": ocr_entrega, "intento_placa": intento_placa,
        "motivo_placa": motivo_placa,
        # VLM post-boundary (patrón OCR): corre sobre la derivada ya publicada y
        # marcada; un fallo queda aislado y reportado por prompt.
        **_coordinar_vlm(
            redactada, vlm_consumidor, salida.get("ref_ejecucion", ref_ejecucion),
        ),
    })
    return salida


# Alias explícito para consumidores que nombran la operación por evidencia.
coordinar_evidencia = coordinar_redaccion
