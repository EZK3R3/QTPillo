"""Caso de uso del motor de video: `analizar_clip_video` (CA-motor-video-hechos, T4).

Orquesta, con dependencias inyectadas, el análisis de un clip ya ingerido por CA-2/CA-3:

    validar reporte -> cargar clip original -> verificar SHA de servidor -> componer manifiesto de
    video (clip + fotogramas clave del mismo reporte) -> extraer hechos con el VLM de video ->
    mapear tristate -> auditar

Reglas (D9 del plan):

- Al modelo va el **clip original**; nunca los fotogramas anonimizados de CA-3 como sustituto.
- El hash que decide la integridad es el de servidor (`sha256_servidor` ya registrado por CA-2/CA-3):
  no se recalcula como prueba nueva, se comprueba que el clip leído coincide. Discrepancia → fallo.
- Tristate observable: ``completado_con_hechos`` (≥1 hecho o hecho temporal determinado),
  ``completado_sin_hechos`` (salida válida sin determinables) o ``no_completado`` (cualquier fallo).
  Un fallo NUNCA se presenta como lista vacía ni como negativo.
- En ``no_completado`` se conservan el clip y los resultados previos válidos y NO se publica ninguna
  propuesta: el flujo normativo (segundo LLM, D.04/CA-5) queda fuera de este módulo y no se invoca.
- Sin DDL ni objetos nuevos: el estado observable se deja en la tabla vigente (`reportes_clips.estado`)
  y en `auditoria_log` con la acción ``clip.analisis_ok`` / ``clip.analisis_fallo``.
- Sin PII: los logs ``[VideoMotor]`` y los detalles de auditoría solo portan `reporte_id`, etapa,
  código, backend, estado y conteos; nunca placas, rutas completas, bytes, URLs ni credenciales.

El módulo no conoce PostgreSQL, Storage ni el gateway: los puertos se inyectan.
"""

from __future__ import annotations

import hashlib
import logging
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from qtpillo_clasificador.contratos import ContratoInvalido, HechosInvalidos
from qtpillo_clasificador.percepcion import componer_solicitud_video, extraer_hechos_video
from qtpillo_clasificador.video_temporal import DURACION_MAX_MS, DURACION_MIN_MS

from ..adaptadores.inferencia.neurocnt_vlm_video import (
    BACKEND_VIDEO_ESPERADO,
    PROMPT_VERSION_NEUROCNT_VLM_VIDEO,
)

_log = logging.getLogger("video_motor")

MAX_CLIP_BYTES = 33554432
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class ResultadoAnalisisVideo:
    """Resultado observable del análisis de un clip (tristate, sin PII)."""

    reporte_id: str
    estado: str  # completado_con_hechos | completado_sin_hechos | no_completado
    backend: str | None = None
    hechos: tuple[dict[str, Any], ...] = ()
    hechos_temporales: tuple[dict[str, Any], ...] = ()
    codigo: str | None = None
    etapa: str | None = None
    reintentable: bool = False
    traza_id: str | None = None
    reutilizada: bool = False

    def a_dict(self) -> dict[str, Any]:
        return {
            "reporte_id": self.reporte_id,
            "estado": self.estado,
            "backend": self.backend,
            "codigo": self.codigo,
            "etapa": self.etapa,
            "reintentable": self.reintentable,
            "traza_id": self.traza_id,
            "reutilizada": self.reutilizada,
            "hechos": list(self.hechos),
            "hechos_temporales": list(self.hechos_temporales),
        }


def _log_motor(etapa: str, reporte_id: str, *, backend: str | None = None, codigo: str | None = None, dur_ms: float = 0.0) -> None:
    """Log saneado: solo reporte_id, etapa, backend, código y duración (sin PII)."""
    partes = ["[VideoMotor]", f"reporte={reporte_id}", f"etapa={etapa}", f"dur_ms={int(dur_ms)}"]
    if backend:
        partes.append(f"backend={backend}")
    if codigo:
        partes.append(f"codigo={codigo}")
    _log.info(" ".join(partes))


def _fallo(
    reporte_id: str,
    codigo: str,
    etapa: str,
    *,
    reintentable: bool = False,
    traza_id: str | None = None,
) -> ResultadoAnalisisVideo:
    return ResultadoAnalisisVideo(
        reporte_id=reporte_id,
        estado="no_completado",
        codigo=codigo,
        etapa=etapa,
        reintentable=reintentable,
        traza_id=traza_id,
    )


def _evidencia_clip(clip: Mapping[str, Any], contenido: bytes) -> dict[str, Any]:
    evidencia_id = clip.get("evidencia_id")
    if not isinstance(evidencia_id, str):
        evidencia_id = str(uuid5(NAMESPACE_URL, f"clip:{clip.get('reporte_id')}"))
    return {
        "evidencia_id": evidencia_id,
        "orden": 1,
        "transformacion_version": str(clip.get("transformacion_version") or "original-clip.v1"),
        "mime_type": str(clip.get("mime") or "video/mp4"),
        "bytes": len(contenido),
        "longitud_px": int(clip.get("ancho_px") or 1) or 1,
        "altura_px": int(clip.get("alto_px") or 1) or 1,
    }


def _evidencias_fotogramas(filas: list[Mapping[str, Any]]) -> list[dict[str, Any]]:
    evidencias: list[dict[str, Any]] = []
    for indice, fila in enumerate(filas):
        evidencia_id = fila.get("evidencia_id") or fila.get("id")
        if not isinstance(evidencia_id, str):
            continue
        evidencias.append({
            "evidencia_id": evidencia_id,
            "orden": indice + 2,
            "transformacion_version": str(fila.get("transformacion_version") or "clave.v1"),
            "mime_type": str(fila.get("mime") or "image/jpeg"),
            "bytes": int(fila.get("tamano_bytes") or fila.get("bytes") or 1) or 1,
            "longitud_px": int(fila.get("ancho_px") or 1) or 1,
            "altura_px": int(fila.get("alto_px") or 1) or 1,
        })
    return evidencias


def _backend_de(vlm_video: Any) -> str | None:
    evento = getattr(vlm_video, "ultimo_evento", None)
    if isinstance(evento, Mapping):
        backend = evento.get("backend")
        if isinstance(backend, str):
            return backend
    return None


def _traza_de(vlm_video: Any) -> str | None:
    evento = getattr(vlm_video, "ultimo_evento", None)
    if isinstance(evento, Mapping):
        traza = evento.get("traza_id")
        if isinstance(traza, str):
            return traza
    return None


def _auditar(repositorio_clip: Any, accion: str, reporte_id: str, detalle: Mapping[str, Any]) -> None:
    auditar = getattr(repositorio_clip, "auditar", None)
    if not callable(auditar):
        return
    try:
        auditar(accion, reporte_id, dict(detalle))
    except Exception:  # noqa: BLE001 - la auditoría no debe enmascarar el resultado
        pass


def _resultado_previo(repositorio_clip: Any, reporte_id: str, sha_clip: str) -> ResultadoAnalisisVideo | None:
    """Reutiliza un análisis válido previo del mismo clip (idempotencia sin DDL nueva)."""
    leer = getattr(repositorio_clip, "analisis_previo", None)
    if not callable(leer):
        return None
    try:
        previo = leer(reporte_id)
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(previo, Mapping):
        return None
    if previo.get("sha256_clip") not in (None, sha_clip):
        return None
    if previo.get("estado") not in ("completado_con_hechos", "completado_sin_hechos"):
        return None

    def _lista(valor: object) -> tuple[dict[str, Any], ...]:
        # La auditoría vigente guarda conteos; una extracción futura puede guardar las listas.
        if isinstance(valor, (list, tuple)):
            return tuple(item for item in valor if isinstance(item, Mapping))
        return ()

    return ResultadoAnalisisVideo(
        reporte_id=reporte_id,
        estado=str(previo["estado"]),
        backend=previo.get("backend"),
        hechos=_lista(previo.get("hechos")),
        hechos_temporales=_lista(previo.get("hechos_temporales")),
        traza_id=previo.get("traza_id"),
        reutilizada=True,
    )


def _es_determinado(hecho: Mapping[str, Any]) -> bool:
    return hecho.get("indeterminado") is False


def analizar_clip_video(
    reporte_id: str,
    *,
    repositorio_clip: Any,
    vlm_video: Any,
    evaluador_video: Any = None,
    observador: Callable[[Mapping[str, Any]], None] | None = None,
) -> ResultadoAnalisisVideo:
    """Analiza el clip original de `reporte_id` y devuelve un resultado tristate observable."""
    if not isinstance(reporte_id, str) or not reporte_id.strip():
        raise ValueError("reporte_id requerido")
    inicio = time.monotonic()

    def _emitir(resultado: ResultadoAnalisisVideo) -> ResultadoAnalisisVideo:
        _log_motor(
            resultado.etapa or resultado.estado,
            reporte_id,
            backend=resultado.backend,
            codigo=resultado.codigo,
            dur_ms=(time.monotonic() - inicio) * 1000.0,
        )
        if observador is not None:
            try:
                observador(resultado.a_dict())
            except Exception:  # noqa: BLE001
                pass
        return resultado

    try:
        cargar_clip = getattr(repositorio_clip, "cargar_clip", None)
        if not callable(cargar_clip):
            raise ValueError("repositorio_clip.cargar_clip requerido")
        clip = cargar_clip(reporte_id)
    except ValueError:
        raise
    except Exception:  # noqa: BLE001
        return _emitir(_fallo(reporte_id, "video_clip_no_disponible", "descarga", reintentable=True))

    if not isinstance(clip, Mapping):
        return _emitir(_fallo(reporte_id, "video_clip_no_disponible", "descarga", reintentable=True))

    contenido = clip.get("contenido")
    mime = clip.get("mime")
    duracion = clip.get("duracion_ms")
    sha_servidor = clip.get("sha256_servidor")
    if (
        not isinstance(contenido, bytes) or not contenido or len(contenido) > MAX_CLIP_BYTES
        or mime not in ("video/mp4", "video/webm")
        or not isinstance(duracion, int) or isinstance(duracion, bool) or not DURACION_MIN_MS <= duracion <= DURACION_MAX_MS
    ):
        return _emitir(_fallo(reporte_id, "video_clip_invalido", "descarga"))
    if not isinstance(sha_servidor, str) or not _SHA256_RE.match(sha_servidor):
        return _emitir(_fallo(reporte_id, "video_clip_invalido", "hash"))
    sha_clip = hashlib.sha256(contenido).hexdigest()
    if sha_clip != sha_servidor:
        return _emitir(_fallo(reporte_id, "video_clip_invalido", "hash"))

    previo = _resultado_previo(repositorio_clip, reporte_id, sha_clip)
    if previo is not None:
        _auditar(repositorio_clip, "clip.analisis_ok", reporte_id, {
            "estado": previo.estado, "backend": previo.backend, "reutilizada": True,
        })
        return _emitir(previo)

    configuracion = getattr(vlm_video, "configuracion", None)
    modelo_id = getattr(configuracion, "modelo_id", None)
    if not isinstance(modelo_id, str) or not modelo_id:
        return _emitir(_fallo(reporte_id, "video_incompatibilidad_contractual", "configuracion"))

    listar_fotogramas = getattr(repositorio_clip, "fotogramas", None)
    filas = listar_fotogramas(reporte_id) if callable(listar_fotogramas) else []
    evidencias = [_evidencia_clip(clip, contenido), *_evidencias_fotogramas(list(filas or []))]
    try:
        solicitud = componer_solicitud_video(
            extraccion_id=str(uuid4()),
            modelo_id=modelo_id,
            prompt_version=PROMPT_VERSION_NEUROCNT_VLM_VIDEO,
            catalogo_version=1,
            evidencias=evidencias,
            catalogo=clip.get("catalogo") or _catalogo_vigente(),
            duracion_clip_ms=duracion,
        )
    except ContratoInvalido:
        return _emitir(_fallo(reporte_id, "video_entrada_invalida", "preflight"))

    try:
        salida = extraer_hechos_video(solicitud, proveedor=vlm_video)
    except HechosInvalidos:
        return _emitir(_cierre_fallo(
            repositorio_clip, reporte_id, "video_salida_invalida", "validacion", False, _traza_de(vlm_video)
        ))
    except Exception as exc:  # noqa: BLE001
        codigo = getattr(exc, "codigo", None) or "video_no_completado"
        etapa = getattr(exc, "etapa", None) or "motor"
        reintentable = bool(getattr(exc, "reintentable", True))
        return _emitir(_cierre_fallo(repositorio_clip, reporte_id, codigo, etapa, reintentable, _traza_de(vlm_video)))

    backend = _backend_de(vlm_video) or BACKEND_VIDEO_ESPERADO
    hechos = tuple(salida.get("hechos") or ())
    temporales = tuple(salida.get("hechos_temporales") or ())
    determinados = any(_es_determinado(hecho) for hecho in (*hechos, *temporales))
    estado = "completado_con_hechos" if determinados else "completado_sin_hechos"
    resultado = ResultadoAnalisisVideo(
        reporte_id=reporte_id,
        estado=estado,
        backend=backend,
        hechos=hechos,
        hechos_temporales=temporales,
        traza_id=_traza_de(vlm_video),
    )
    _auditar(repositorio_clip, "clip.analisis_ok", reporte_id, {
        "estado": estado,
        "backend": backend,
        "hechos": len(hechos),
        "hechos_temporales": len(temporales),
        "determinados": determinados,
    })
    if estado == "completado_con_hechos":
        _disparar_normativo(repositorio_clip, reporte_id, resultado, evaluador_video)
    return _emitir(resultado)


def _hechos_temporales_para_persistir(temporales: tuple[dict[str, Any], ...]) -> list[dict[str, Any]]:
    """Aplana `tiempo` (instante XOR intervalo) al esquema de `video_hechos`; sin hechos de imagen."""
    filas: list[dict[str, Any]] = []
    for hecho in temporales:
        if not isinstance(hecho, Mapping):
            continue
        tiempo = hecho.get("tiempo")
        if not isinstance(tiempo, Mapping):
            continue
        fila: dict[str, Any] = {
            "clave": hecho.get("clave"),
            "valor": hecho.get("valor"),
            "indeterminado": bool(hecho.get("indeterminado")),
            "confianza": float(hecho.get("confianza") or 0),
            "fotogramas": hecho.get("fotogramas") or [],
            "descripcion": hecho.get("descripcion"),
        }
        if "instante_ms" in tiempo:
            fila["instante_ms"] = tiempo.get("instante_ms")
        else:
            intervalo = tiempo.get("intervalo") or {}
            fila["inicio_ms"] = intervalo.get("inicio_ms")
            fila["fin_ms"] = intervalo.get("fin_ms")
        filas.append(fila)
    return filas


def _disparar_normativo(
    repositorio_clip: Any,
    reporte_id: str,
    resultado: ResultadoAnalisisVideo,
    evaluador_video: Any,
) -> Any:
    """Persiste hechos temporales y ejecuta el flujo normativo; un fallo NO revierte el clip."""
    if evaluador_video is None:
        return None
    guardar = getattr(repositorio_clip, "guardar_hechos", None)
    if not callable(guardar):
        return None
    hechos = _hechos_temporales_para_persistir(resultado.hechos_temporales)
    if not hechos:
        return None
    analisis = {
        "traza_id": resultado.traza_id,
        "backend": resultado.backend,
        "modelo_id": None,
        "prompt_version": None,
    }
    try:
        filas = guardar(reporte_id, hechos, analisis=analisis)
        from .flujo_normativo_video import ejecutar_normativo_video

        return ejecutar_normativo_video(
            reporte_id, filas, repositorio=repositorio_clip, evaluador=evaluador_video
        )
    except Exception as exc:  # noqa: BLE001 - el fallo normativo no enmascara el análisis de hechos
        _auditar(repositorio_clip, "clip.normativo_fallo", reporte_id, {
            "etapa": "normativo",
            "codigo": getattr(exc, "codigo", None) or "video_normativo_no_completado",
        })
        return None


def _cierre_fallo(
    repositorio_clip: Any, reporte_id: str, codigo: str, etapa: str, reintentable: bool, traza_id: str | None,
) -> ResultadoAnalisisVideo:
    # No se borra ni sobrescribe nada: el clip original y los resultados previos válidos quedan intactos.
    # El flujo normativo no se invoca aquí: cero propuestas a partir de una salida parcial o inválida.
    _auditar(repositorio_clip, "clip.analisis_fallo", reporte_id, {
        "codigo": codigo, "etapa": etapa, "reintentable": reintentable,
    })
    return _fallo(reporte_id, codigo, etapa, reintentable=reintentable, traza_id=traza_id)


def _catalogo_vigente() -> list[dict[str, Any]]:
    """Catálogo de hechos v1 embebido: respaldo cuando el repositorio no lo entrega."""
    from qtpillo_clasificador.video_temporal import CLAVES_CATALOGO

    definicion: dict[str, tuple[str, list[Any] | None, str]] = {
        "conductor.casco": ("texto", ["presente", "ausente"], "unico"),
        "vehiculo.tipo": ("texto", ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "unico"),
        "vehiculo.posicion": ("texto", ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "unico"),
        "calzada.bloqueada": ("booleano", [True, False], "unico"),
        "personas.cantidad": ("numero", None, "multiple"),
        "adelantamiento.trayectoria": ("texto", ["por_derecha", "entre_vehiculos", "otro"], "unico"),
        "sentido.contrario_indicio": ("booleano", [True, False], "unico"),
        "detencion.pasajeros_lugar": ("texto", ["lugar_no_demarcado", "paradero_autorizado", "otro"], "unico"),
        "peaton.cruce_relacion": ("texto", ["en_cruce", "fuera_cruce", "otro"], "unico"),
        "senal.detencion_secuencia": ("texto", ["roja", "amarilla", "pare", "rojo_intermitente"], "unico"),
        "ceda_paso.conducta": ("texto", ["reduce", "detiene", "continua_sin_ceder", "otro"], "unico"),
        "espacio.prohibido_trayectoria": (
            "texto",
            ["acera", "plaza", "via_peatonal", "separador", "berma", "canalizacion", "zona_verde", "via_no_motorizados", "otro"],
            "unico",
        ),
        "adelantamiento.lugar_restringido": (
            "texto",
            ["berma", "tunel", "puente", "curva", "paso_nivel", "cruce_no_regulado", "cima_cuesta", "senal_restriccion", "otro"],
            "unico",
        ),
        "senal_agente.respuesta": ("texto", ["atiende", "no_atiende", "otro"], "unico"),
        "emergencia.respuesta": ("texto", ["orilla", "detiene", "continua", "otro"], "unico"),
    }
    return [
        {
            "clave": clave,
            "tipo_valor": definicion[clave][0],
            "valores_permitidos": definicion[clave][1],
            "cardinalidad": definicion[clave][2],
            "requiere_soporte_visual": True,
            "version": 1,
        }
        for clave in CLAVES_CATALOGO
    ]


__all__ = [
    "DURACION_MAX_MS",
    "DURACION_MIN_MS",
    "MAX_CLIP_BYTES",
    "ResultadoAnalisisVideo",
    "analizar_clip_video",
]
