"""Puente del worker hacia NeuralMask/EgoBlur.

Este módulo es deliberadamente un adaptador: NeuralMask produce las derivadas,
Storage las confirma y el resultado que vuelve a la orquestación no contiene
bytes. OCR es opt-in y recibe el recorte efímero que prepara NeuralMask.
"""

from __future__ import annotations

from typing import Any, Callable

from neuralmask.pipeline import procesar_imagen
from neuralmask.redaccion import NeuralMaskError, clave_modelo, log_neuralmask


def _invocar(resolved: Any, *args: Any) -> Any:
    return resolved(*args) if callable(resolved) else resolved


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
        return {
            "evidencia_id": evidencia_id, "derivada_id": existente,
            "reutilizada": True, "artefactos": [], "ocr_entrega": None,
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
    if marcar_derivada_verificada is not None:
        for artefacto in artefactos:
            if artefacto.get("tipo") == "redactada":
                marcar_derivada_verificada(artefacto["id"])
    derivada_id = salida.get("derivada_id", evidencia_id)
    ocr_entrega = None
    if ocr_consumidor is not None:
        # El OCR corre SOLO aquí, post-boundary, sobre la derivada ya publicada
        # y marcada (`procesar_imagen` sigue con `ocr_consumidor=None`). Un
        # fallo del proveedor queda aislado: la redacción y el cierre siguen y
        # la lectura se reporta como no utilizable.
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
    salida.update({
        "evidencia_id": evidencia_id, "reutilizada": False,
        "artefactos": artefactos, "derivada_id": derivada_id,
        "ocr_entrega": ocr_entrega,
    })
    return salida


# Alias explícito para consumidores que nombran la operación por evidencia.
coordinar_evidencia = coordinar_redaccion
