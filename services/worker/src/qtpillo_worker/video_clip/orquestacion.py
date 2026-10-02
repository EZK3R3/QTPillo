"""Integracion worker end-to-end del procesamiento de clip (T4 del plan).

Construye los `PuertosClip` de `video_clip.caso_uso.procesar_clip_video` a partir
de las dependencias reales (repositorio Postgres, Storage y el pipeline de
anonimizacion) y expone `ejecutar_procesamiento_clip(reporte_id)`. El caso de uso
sigue siendo el dueno de la secuencia y del cierre; este modulo solo aporta IO.

Reglas que este modulo materializa:

- `registrar_acceso` (auditoria `clip.acceso`) ANTES de descargar el original.
- El original jamas se reescribe: solo se descarga y se remuxea en memoria (T2).
- Cada fotograma anonimizado se sube a `evidencias-derivadas` en
  `<uid>/<reporte_id>/<uuid>_(clave_i|recibida_i).jpg` y se registra en
  `clips_fotogramas` (lote 127). NO se inserta nada en `public.evidencias`.
- Idempotencia por `UNIQUE(reporte_id, tipo, indice)`: un reintento concurrente
  reutiliza la fila vigente y descarta el objeto recien subido para no dejar
  huerfanos. La compensacion (`borrar_derivada`) solo actua sobre objetos
  insertados en ESTA corrida, nunca sobre filas de corridas previas.
- La reconciliacion compara fila contra objeto descargado (sha + tamano) con
  `neuralmask.redaccion.verificar_reconciliacion`.
- Sin video anonimizado completo: solo se persisten JPEG.


"""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from typing import Any

from neuralmask.redaccion import verificar_reconciliacion

from .anonimizacion import anonimizar_fotograma_clip
from .caso_uso import (
    MODELO_CLAVE,
    PuertosClip,
    ResultadoProcesamientoClip,
    procesar_clip_video,
)
from .ffmpeg import extraer_fotogramas_clave, remuxar_clip, sondar_clip
from .persistencia import RepositorioClips

BUCKET_ORIGINALES = "evidencias-clips-originales"
BUCKET_RECIBIDOS = "evidencias-originales"
BUCKET_DERIVADAS = "evidencias-derivadas"
MIME_JPEG = "image/jpeg"


@dataclass
class DependenciasClip:
    """Dependencias inyectables de una corrida de video (todo IO vive aqui).

    `repositorio` es `RepositorioClips` (o un doble con la misma superficie);
    `storage` expone `subir_objeto`/`descargar_objeto`/`eliminar_objeto`
    (p. ej. `SupabaseStorage`); `detector` es el detector EgoBlur (None => JIT real
    via `neuralmask.deteccion.detectar`).
    """

    repositorio: Any
    storage: Any
    detector: Any = None
    bucket_originales: str = BUCKET_ORIGINALES
    bucket_recibidos: str = BUCKET_RECIBIDOS
    bucket_derivadas: str = BUCKET_DERIVADAS


@dataclass
class _EstadoCorrida:
    """Estado mutable de una corrida: solo las rutas insertadas por ESTA corrida."""

    insertadas: set[str] = field(default_factory=set)
    #: Motivos cerrados de no-vinculacion de placa objetivo observados (T3/D4), sin PII.
    motivos_no_vinculo: set[str] = field(default_factory=set)


def _uid_de(clip: dict[str, Any], reporte_id: str) -> str:
    autor = str(clip.get("autor_id") or "").strip()
    return autor or reporte_id


def construir_puertos_clip(
    reporte_id: str, deps: DependenciasClip, *, clip: dict[str, Any] | None = None
) -> PuertosClip:
    """Arma los puertos reales de la corrida de un clip.

    No abre conexiones: solo cierra sobre `deps`. Las lecturas/escrituras ocurren
    cuando el caso de uso invoca cada puerto.
    """
    repo = deps.repositorio
    storage = deps.storage
    estado = _EstadoCorrida()

    def leer_clip() -> dict[str, Any] | None:
        return clip if clip is not None else repo.leer_clip(reporte_id)

    def descargar_clip() -> bytes:
        fila = leer_clip()
        if not fila:
            from .errores import ErrorVideoClip, ref_nueva

            raise ErrorVideoClip("storage_fallo", False, ref_nueva(), "descarga")
        # Acceso auditado ANTES de descargar (patron AlmacenDerivadas).
        repo.auditar("clip.acceso", reporte_id, {"motivo": "video_clip"})
        return storage.descargar_objeto(deps.bucket_originales, fila["ruta_storage"])

    def leer_hash_servidor() -> str:
        fila = leer_clip() or {}
        return str(fila.get("sha256_servidor") or "")

    def descargar_recibidos() -> list[bytes]:
        recibidos = repo.listar_recibidos(reporte_id) or []
        return [
            storage.descargar_objeto(fila.get("bucket") or BUCKET_RECIBIDOS, fila["ruta_storage"])
            for fila in recibidos
        ]

    def consultar_derivadas(_reporte: str, _modelo: str) -> list[dict[str, Any]]:
        return repo.listar_fotogramas(reporte_id) or []

    # T3: resuelve UNA vez los objetivos del reporte (vehiculos_reporte.es_objetivo) y si el
    # ciudadano declaro un objetivo en metadatos_captura. Sin PII: solo ids/booleano.
    _objetivos_cache: list[dict[str, Any]] | None = None
    _objetivo_declarado = False

    def _objetivos() -> list[dict[str, Any]]:
        nonlocal _objetivos_cache, _objetivo_declarado
        if _objetivos_cache is None:
            listar = getattr(repo, "listar_objetivos", None)
            _objetivos_cache = list(listar(reporte_id) or []) if callable(listar) else []
            declarado = getattr(repo, "objetivo_declarado", None)
            _objetivo_declarado = bool(declarado(reporte_id)) if callable(declarado) else False
        return _objetivos_cache

    def anonimizar(jpeg: bytes) -> dict[str, Any]:
        resultado = anonimizar_fotograma_clip(
            jpeg, vehiculos=_objetivos(), detector=deps.detector
        )
        motivo = resultado.get("motivo_no_vinculo")
        if motivo:
            estado.motivos_no_vinculo.add(str(motivo))
        return resultado

    def publicar(arte: dict[str, Any]) -> dict[str, Any]:
        fila_clip = leer_clip() or {}
        uid = _uid_de(fila_clip, reporte_id)
        tipo = str(arte["tipo"])
        indice = int(arte["indice"])
        contenido = arte["contenido"]
        sha = hashlib.sha256(contenido).hexdigest()
        ruta = f"{uid}/{reporte_id}/{uuid.uuid4()}_{tipo}_{indice}.jpg"
        storage.subir_objeto(deps.bucket_derivadas, ruta, contenido, MIME_JPEG, sobrescribir=False)
        fila = {
            "reporte_id": reporte_id,
            "tipo": tipo,
            "indice": indice,
            "ruta_storage": ruta,
            "sha256": sha,
            "mime": MIME_JPEG,
            "tamano_bytes": len(contenido),
            "ancho_px": int(arte.get("ancho_px") or 1),
            "alto_px": int(arte.get("alto_px") or 1),
            "modelo_id": str(arte.get("modelo_id") or MODELO_CLAVE),
            "regiones_redactadas": list(arte.get("regiones") or []),
        }
        try:
            fila_db, insertada = repo.insertar_fotograma(fila)
        except Exception:
            # Sin fila no hay registro: el objeto recien subido queda huerfano y se
            # compensa aqui, antes de propagar el fallo de persistencia.
            try:
                storage.eliminar_objeto(deps.bucket_derivadas, ruta)
            except Exception:  # noqa: BLE001 - compensacion best-effort
                pass
            raise
        if insertada:
            estado.insertadas.add(ruta)
            return fila_db
        # La fila ya existia (reintento/concurrencia): el objeto recien subido es
        # huerfano y se descarta; la fila vigente conserva su propio objeto.
        if str(fila_db.get("ruta_storage")) != ruta:
            try:
                storage.eliminar_objeto(deps.bucket_derivadas, ruta)
            except Exception:  # noqa: BLE001 - compensacion best-effort
                pass
        return fila_db

    def reconciliar(fila: dict[str, Any]) -> bool:
        objeto = storage.descargar_objeto(deps.bucket_derivadas, fila["ruta_storage"])
        return verificar_reconciliacion(
            {
                "sha256": fila.get("sha256"),
                "derivada_de": fila.get("reporte_id") or reporte_id,
                "tamano_bytes": fila.get("tamano_bytes"),
                "purgado_en": None,
            },
            {"tamano_bytes": len(objeto), "sha256": hashlib.sha256(objeto).hexdigest()},
        )

    def borrar_derivada(ruta_storage: str) -> None:
        # Solo compensa lo insertado en esta corrida (D8 v2): una fila vigente de
        # una corrida previa jamas se borra.
        if ruta_storage not in estado.insertadas:
            return
        try:
            storage.eliminar_objeto(deps.bucket_derivadas, ruta_storage)
        finally:
            repo.borrar_fotograma(ruta_storage)
            estado.insertadas.discard(ruta_storage)

    def marcar_estado(estado_clip: str) -> None:
        # D4: el motivo de no-vinculacion se registra UNA vez por corrida, en el cierre
        # exitoso, sin PII y sin hacer fallar ni reintentar el clip.
        if estado_clip == "procesado" and estado.motivos_no_vinculo:
            for motivo in sorted(estado.motivos_no_vinculo):
                repo.auditar(
                    "clip.no_vinculo", reporte_id,
                    {"etapa": "anonimizacion", "motivo": motivo,
                     "objetivo_declarado": _objetivo_declarado},
                )
        repo.marcar_estado(reporte_id, estado_clip)

    def auditar(accion: str, detalle: dict[str, Any]) -> None:
        resultado = "error" if str(accion).endswith(".fallo") else "ok"
        repo.auditar(accion, reporte_id, detalle, resultado=resultado)

    return PuertosClip(
        descargar_clip=descargar_clip,
        leer_hash_servidor=leer_hash_servidor,
        sondar=lambda contenido: sondar_clip(contenido),
        remuxar=lambda contenido: remuxar_clip(contenido),
        extraer_clave=lambda remux, duracion: extraer_fotogramas_clave(remux, duracion),
        anonimizar=anonimizar,
        descargar_recibidos=descargar_recibidos,
        consultar_derivadas=consultar_derivadas,
        publicar=publicar,
        reconciliar=reconciliar,
        borrar_derivada=borrar_derivada,
        marcar_estado=marcar_estado,
        auditar=auditar,
    )


def ejecutar_procesamiento_clip(
    reporte_id: str,
    *,
    repositorio: Any,
    storage: Any,
    detector: Any = None,
) -> ResultadoProcesamientoClip:
    """Corre el procesamiento completo de un clip y devuelve su resultado observable."""
    deps = DependenciasClip(repositorio=repositorio, storage=storage, detector=detector)
    return procesar_clip_video(reporte_id, construir_puertos_clip(reporte_id, deps))


def construir_dependencias_clip(database_url: str, storage: Any, *, detector: Any = None) -> DependenciasClip:
    """Conveniencia de composicion: repositorio Postgres real + Storage + detector."""
    return DependenciasClip(
        repositorio=RepositorioClips(database_url), storage=storage, detector=detector
    )


__all__ = [
    "BUCKET_DERIVADAS",
    "BUCKET_ORIGINALES",
    "BUCKET_RECIBIDOS",
    "DependenciasClip",
    "construir_dependencias_clip",
    "construir_puertos_clip",
    "ejecutar_procesamiento_clip",
]
