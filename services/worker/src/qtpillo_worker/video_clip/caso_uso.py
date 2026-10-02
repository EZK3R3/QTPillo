"""Caso de uso `procesar_clip_video` (CA-worker-video-clip, T1 del plan).

Worker-local ([DEFAULT] del plan, para no tocar el dominio de CA-2). Orquesta,
con dependencias inyectadas, la corrida completa de un clip:

    idempotencia -> descarga -> SHA-256 de servidor -> sondaje -> remux ->
    extraccion de 5 fotogramas clave -> anonimizacion (clave + recibidos) ->
    persistencia -> reconciliacion -> `marcar_estado` + auditoria

Reglas (D2/D3/D8/D9/D10 del plan):

- El hash que decide la integridad es SIEMPRE el de servidor
  (`reportes_clips.sha256_servidor`): `hashlib.sha256(contenido)` comparado
  contra el valor persistido. Ausente/malformado -> `hash_no_verificable`;
  discrepancia -> `hash_mismatch`. En ambos casos no se declara exito y no se
  reintenta sin cambiar la entrada.
- El original nunca se reescribe; el remux vive solo en memoria/temporal.
- Idempotencia por material: si el conjunto completo esperado
  (`NUM_FOTOGRAMAS_CLAVE` + recibidos) ya existe valido, se reutiliza sin nueva
  fila/objeto/evento.
- Cualquier fallo -> `estado='fallido'` con etapa y codigo, se compensan los
  objetos pendientes y NUNCA se presenta un parcial como completo.
- Sin PII: la salida y los logs solo portan `reporte_id`, etapa, codigo, conteos
  y `ref_ejecucion`; nunca placas, bboxes, rutas completas, bytes ni URLs.
- NUNCA se genera ni retiene un video anonimizado completo (solo JPG/miniatura).

Nota de alcance: la persistencia se inyecta por puertos; el caso de uso no
conoce el esquema. La eleccion del modelo de persistencia (tabla/DDL) es una
decision de diseno fuera de este modulo.
"""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass
from typing import Any, Callable

from .errores import ErrorVideoClip, log_video_worker, ref_nueva

NUM_FOTOGRAMAS_CLAVE = 5
MODELO_CLAVE = "redaccion-egoblur-gen2"
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


@dataclass(frozen=True)
class FotogramaClave:
    """Fotograma anonimizado vinculado al reporte (metadatos, nunca bytes)."""

    ruta_storage: str
    sha256: str
    tipo: str
    ancho_px: int
    alto_px: int

    def a_dict(self) -> dict:
        return {
            "ruta_storage": self.ruta_storage,
            "sha256": self.sha256,
            "tipo": self.tipo,
            "ancho_px": self.ancho_px,
            "alto_px": self.alto_px,
        }


@dataclass(frozen=True)
class ResultadoProcesamientoClip:
    """Resultado observable del procesamiento (exito o fallo por etapa, sin PII)."""

    reporte_id: str
    estado: str  # procesado | fallido
    etapa: str
    ref_ejecucion: str
    fotogramas: tuple[FotogramaClave, ...] = ()
    reutilizada: bool = False
    codigo: str | None = None
    reintentable: bool = False

    def a_dict(self) -> dict:
        return {
            "reporte_id": self.reporte_id,
            "estado": self.estado,
            "etapa": self.etapa,
            "codigo": self.codigo,
            "reintentable": self.reintentable,
            "ref_ejecucion": self.ref_ejecucion,
            "reutilizada": self.reutilizada,
            "fotogramas": [f.a_dict() for f in self.fotogramas],
        }


@dataclass
class PuertosClip:
    """Puertos inyectables de la corrida de video (todo IO queda fuera del caso de uso).

    - `descargar_clip() -> bytes`: bytes del objeto en el bucket WORM (acceso auditado).
    - `leer_hash_servidor() -> str`: `reportes_clips.sha256_servidor`.
    - `sondar(bytes) -> dict`: `{duracion_s, ...}` (T2).
    - `remuxar(bytes) -> bytes`: mp4 faststart copy (T2).
    - `extraer_clave(bytes, duracion_s) -> list[bytes]`: 5 JPG (T2).
    - `anonimizar(jpeg) -> dict`: `{anonimizada_jpg, miniatura_webp, regiones, meta}` (T3).
    - `descargar_recibidos() -> list[bytes]`: los 1-3 fotogramas recibidos (originales).
    - `consultar_derivadas(reporte_id, modelo_id) -> list[dict]`: derivadas validas
      existentes (misma forma que el retorno de `publicar`).
    - `publicar(artefacto: dict) -> dict`: sube objeto + registra fila; retorna la
      fila con `ruta_storage/sha256/tipo/ancho_px/alto_px`.
    - `reconciliar(fila: dict) -> bool`: objeto + fila concuerdan (sha/tamano).
    - `borrar_derivada(ruta_storage) -> None`: compensacion de pendientes.
    - `marcar_estado(estado) -> None`: `UPDATE reportes_clips.estado`.
    - `auditar(accion, detalle) -> None`: constancia sin PII.
    """

    descargar_clip: Callable[[], bytes]
    leer_hash_servidor: Callable[[], str]
    sondar: Callable[[bytes], dict]
    remuxar: Callable[[bytes], bytes]
    extraer_clave: Callable[[bytes, float], list[bytes]]
    anonimizar: Callable[[bytes], dict]
    descargar_recibidos: Callable[[], list[bytes]]
    consultar_derivadas: Callable[[str, str], list[dict]]
    publicar: Callable[[dict], dict]
    reconciliar: Callable[[dict], bool]
    borrar_derivada: Callable[[str], None]
    marcar_estado: Callable[[str], None]
    auditar: Callable[[str, dict], None]


def _sha_valido(valor: Any) -> bool:
    return isinstance(valor, str) and bool(_SHA256_RE.match(valor))


def _llamar0(fn: Callable[[], Any], ref: str, etapa: str, codigo: str, reintentable: bool):
    try:
        return fn()
    except ErrorVideoClip:
        raise
    except Exception as exc:  # noqa: BLE001 - se traduce a envelope cerrado
        raise ErrorVideoClip(codigo, reintentable, ref, etapa) from exc


def _llamar1(fn: Callable[[Any], Any], arg: Any, ref: str, etapa: str, codigo: str, reintentable: bool):
    try:
        return fn(arg)
    except ErrorVideoClip:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ErrorVideoClip(codigo, reintentable, ref, etapa) from exc


def _llamar2(fn, a, b, ref, etapa, codigo, reintentable):
    try:
        return fn(a, b)
    except ErrorVideoClip:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ErrorVideoClip(codigo, reintentable, ref, etapa) from exc


def _fotograma_desde(fila: dict) -> FotogramaClave:
    return FotogramaClave(
        ruta_storage=str(fila["ruta_storage"]),
        sha256=str(fila.get("sha256", "")),
        tipo=str(fila.get("tipo", "")),
        ancho_px=int(fila.get("ancho_px", 0) or 0),
        alto_px=int(fila.get("alto_px", 0) or 0),
    )


def _procesado(reporte_id, ref, fotogramas, *, reutilizada, etapa):
    return ResultadoProcesamientoClip(
        reporte_id=reporte_id,
        estado="procesado",
        etapa=etapa,
        ref_ejecucion=ref,
        fotogramas=tuple(fotogramas),
        reutilizada=reutilizada,
    )


def _fallido(reporte_id, exc: ErrorVideoClip):
    return ResultadoProcesamientoClip(
        reporte_id=reporte_id,
        estado="fallido",
        etapa=exc.etapa,
        ref_ejecucion=exc.ref_ejecucion,
        codigo=exc.codigo,
        reintentable=exc.reintentable,
    )


def _compensar(puertos: PuertosClip, pendientes: list[dict]) -> None:
    for fila in pendientes:
        ruta = fila.get("ruta_storage")
        if not ruta:
            continue
        try:
            puertos.borrar_derivada(ruta)
        except Exception:  # noqa: BLE001 - compensacion best-effort
            pass


def _cerrar_fallo(puertos, reporte_id, exc, pendientes) -> ResultadoProcesamientoClip:
    _compensar(puertos, pendientes)
    try:
        puertos.marcar_estado("fallido")
    except Exception:  # noqa: BLE001 - el cierre no debe enmascarar el fallo original
        pass
    try:
        puertos.auditar("clip.fallo", {"etapa": exc.etapa, "codigo": exc.codigo})
    except Exception:  # noqa: BLE001
        pass
    log_video_worker(exc.etapa, exc.ref_ejecucion, reporte_id=reporte_id, estado="fallida", codigo=exc.codigo)
    return _fallido(reporte_id, exc)


def procesar_clip_video(reporte_id: str, puertos: PuertosClip) -> ResultadoProcesamientoClip:
    """Procesa un clip y deja un resultado observable de exito/fallo por etapa.

    No lanza por fallos de negocio/operacion: los traduce a un resultado
    `fallido` con `etapa`/`codigo`/`reintentable`. Un error de programacion
    (puerto ausente) se propaga.
    """
    if not isinstance(reporte_id, str) or not reporte_id.strip():
        raise ValueError("reporte_id requerido")
    ref = ref_nueva()
    inicio = time.perf_counter()
    pendientes: list[dict] = []
    try:
        # 0. Idempotencia por material: si el conjunto completo esperado ya es valido, reutiliza.
        recibidos = _llamar0(puertos.descargar_recibidos, ref, "descarga", "storage_fallo", True)
        esperados = NUM_FOTOGRAMAS_CLAVE + len(recibidos or [])
        existentes = _llamar2(
            puertos.consultar_derivadas, reporte_id, MODELO_CLAVE, ref, "idempotencia",
            "persistencia_fallo", True,
        ) or []
        if esperados > 0 and len(existentes) >= esperados:
            fotogramas = [_fotograma_desde(f) for f in existentes]
            log_video_worker("idempotencia", ref, reporte_id=reporte_id, estado="reutilizada")
            return _procesado(reporte_id, ref, fotogramas, reutilizada=True, etapa="idempotencia")

        # 1. Descarga del original (jamas se reescribe).
        contenido = _llamar0(puertos.descargar_clip, ref, "descarga", "storage_fallo", True)
        if not contenido:
            raise ErrorVideoClip("storage_fallo", True, ref, "descarga")

        # 2. Integridad: SIEMPRE el SHA-256 de servidor.
        sha = hashlib.sha256(contenido).hexdigest()
        declarado = _llamar0(puertos.leer_hash_servidor, ref, "hash", "persistencia_fallo", True)
        if not _sha_valido(declarado):
            raise ErrorVideoClip("hash_no_verificable", False, ref, "hash")
        if sha != declarado:
            raise ErrorVideoClip("hash_mismatch", False, ref, "hash")

        # 3. Sondaje + remux + extraccion (T2).
        info = _llamar1(puertos.sondar, contenido, ref, "sondaje", "ffmpeg_fallo", True)
        duracion = float((info or {}).get("duracion_s") or 0.0)
        if duracion <= 0:
            raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
        remux = _llamar1(puertos.remuxar, contenido, ref, "remux", "ffmpeg_fallo", True)
        claves = _llamar2(puertos.extraer_clave, remux, duracion, ref, "extraccion", "ffmpeg_fallo", True) or []
        if len(claves) != NUM_FOTOGRAMAS_CLAVE:
            raise ErrorVideoClip("salida_invalida", False, ref, "extraccion")

        # 4. Anonimizacion (T3): clave + recibidos, fail-closed por fotograma.
        for tipo, lote in (("clave", claves), ("recibida", list(recibidos or []))):
            for indice, jpeg in enumerate(lote):
                resultado = _llamar1(
                    puertos.anonimizar, jpeg, ref, "anonimizacion", "egoblur_fallo", True,
                ) or {}
                anonimizada = resultado.get("anonimizada_jpg") or b""
                miniatura = resultado.get("miniatura_webp") or b""
                if not anonimizada or not miniatura:
                    raise ErrorVideoClip("salida_invalida", False, ref, "anonimizacion")
                meta = dict(resultado.get("meta") or {})
                artefacto = {
                    "tipo": tipo,
                    "indice": indice,
                    "contenido": anonimizada,
                    "miniatura": miniatura,
                    "regiones": resultado.get("regiones") or [],
                    "ancho_px": int(meta.get("ancho_px", 0) or 0),
                    "alto_px": int(meta.get("alto_px", 0) or 0),
                    "modelo_id": MODELO_CLAVE,
                }
                fila = _llamar1(
                    puertos.publicar, artefacto, ref, "persistencia", "persistencia_fallo", True,
                ) or {}
                pendientes.append(fila)

        # 5. Reconciliacion: no se declara exito descoordinado.
        fotogramas = []
        for fila in pendientes:
            ok = _llamar1(
                puertos.reconciliar, fila, ref, "reconciliacion", "persistencia_fallo", True,
            )
            if not ok:
                raise ErrorVideoClip("persistencia_fallo", True, ref, "reconciliacion")
            fotogramas.append(_fotograma_desde(fila))

        # 6. Cierre observable: estado + auditoria.
        puertos.marcar_estado("procesado")
        puertos.auditar("clip.procesado", {"etapa": "procesado", "fotogramas": len(fotogramas)})
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        log_video_worker(
            "cierre", ref, reporte_id=reporte_id, estado="ok", dur_ms=dur_ms,
        )
        return _procesado(reporte_id, ref, fotogramas, reutilizada=False, etapa="procesado")
    except ErrorVideoClip as exc:
        return _cerrar_fallo(puertos, reporte_id, exc, pendientes)
    except Exception as exc:  # noqa: BLE001 - fallo inesperado: cierre fail-closed
        seguro = ErrorVideoClip("persistencia_fallo", True, ref, "persistencia")
        return _cerrar_fallo(puertos, reporte_id, seguro, pendientes)


__all__ = [
    "MODELO_CLAVE",
    "NUM_FOTOGRAMAS_CLAVE",
    "FotogramaClave",
    "PuertosClip",
    "ResultadoProcesamientoClip",
    "procesar_clip_video",
]
