"""Fixture determinista del recorrido E2E local del pipeline completo (T5).

Construye en runtime, con los mecanismos reales, el expediente del reporte
sintético: identidad del autor, objeto original en Storage, reporte+evidencia
candidato de near-duplicate (mismo autor, `creado_en` previo, mismo vector
determinista) e ingesta por la costura productiva `public.crear_reporte` como
`authenticated`. No toca migraciones ni `seed.sql`.

Los UUID son deterministas (uuid5 sobre un espacio fijo) para que una corrida sea
reproducible. La subida a Storage la hace el llamante con
`SupabaseStorage.subir_objeto` (service role solo para Storage; nunca contra
tablas).
"""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid5

from .pipeline_e2e_dobles import vector_determinista

log = logging.getLogger(__name__)

PERFIL_VIGENTE = "perfil-2026-09-v10"
REVISION_DINOV2 = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"
BUCKET_ORIGINALES = "evidencias-originales"
BUCKET_DERIVADAS = "evidencias-derivadas"
CLIENTE_VERSION = "qtpillo-pwa"
ORIGEN_CAPTURA = "live"
LIMITE_BYTES = 1572864
ANCHO_MIN = 64
ALTO_MIN = 64

#: Coordenada dentro de una ciudad activa con polígono (Medellín).
UBICACION_LON = -75.58
UBICACION_LAT = 6.24
PRECISION_GPS_M = 8.0

#: Imagen por defecto del corpus (la de #6561); externa y fuera de git.
IMAGEN_DEFAULT = (
    Path.home() / "Proyects/QTPillo-corpus/corpus/autentica/"
    "c02-carro-mal-parqueado/c02-carro-mal-parqueado-009.jpeg"
)

#: Espacio de nombres fijo: los UUID del fixture son reproducibles.
_ESPACIO = UUID("b7c3f1a2-5d4e-4a91-9c02-6f8e2b1d4a77")


class ErrorE2E(RuntimeError):
    """Error del arnés con código estable y sin contenido sensible."""

    def __init__(self, codigo: str) -> None:
        self.codigo = codigo
        super().__init__(codigo)


@dataclass(frozen=True, slots=True)
class DatosE2E:
    """Identidad determinista del fixture."""

    autor_id: str
    reporte_id: str
    evidencia_uuid: str
    candidato_reporte_id: str
    candidato_evidencia_id: str
    email_autor: str
    ruta_original: str


def _id(nombre: str) -> str:
    return str(uuid5(_ESPACIO, nombre))


def datos_para() -> DatosE2E:
    autor = _id("autor")
    reporte = _id("reporte")
    evidencia_uuid = _id("evidencia")
    return DatosE2E(
        autor_id=autor,
        reporte_id=reporte,
        evidencia_uuid=evidencia_uuid,
        candidato_reporte_id=_id("candidato_reporte"),
        candidato_evidencia_id=_id("candidato_evidencia"),
        email_autor=f"pipeline-e2e-{autor[:8]}@e2e.test",
        ruta_original=f"{autor}/{reporte}/{evidencia_uuid}.jpg",
    )


def comprimir_imagen(ruta: Path) -> tuple[bytes, int, int]:
    """Lee la imagen y la recomprime a JPEG por debajo del límite de captura.

    Inyecta EXIF sintético documentado (`Make`, `Model`, `DateTimeOriginal`) para
    que `exif_consistente` sea evaluable: la imagen del corpus no trae EXIF y sin
    él el piso de señales del perfil vigente no se alcanza. Es dato sintético del
    arnés, no de la imagen original.
    """
    from io import BytesIO

    from PIL import Image

    if not ruta.is_file():
        raise ErrorE2E("pipeline_e2e_imagen_ausente")
    try:
        from neuralmask.imagen_segura import FORMATOS_ADMITIDOS

        with Image.open(ruta, formats=list(FORMATOS_ADMITIDOS)) as imagen:
            imagen = imagen.convert("RGB")
            ancho, alto = imagen.size
            exif = Image.Exif()
            exif[271] = "QTPillo-E2E"          # Make
            exif[272] = "arnes-pipeline-e2e"   # Model
            exif[36867] = "2026:09:01 10:00:00"  # DateTimeOriginal
            for calidad in (85, 70, 55, 40, 25):
                buffer = BytesIO()
                imagen.save(buffer, format="JPEG", quality=calidad,
                            exif=exif.tobytes())
                datos = buffer.getvalue()
                if len(datos) < LIMITE_BYTES:
                    return datos, ancho, alto
    except ErrorE2E:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ErrorE2E("pipeline_e2e_imagen_ausente") from exc
    raise ErrorE2E("pipeline_e2e_imagen_no_comprimible")


def _leer_aviso(cur: Any) -> tuple[str, str]:
    cur.execute(
        "select id, sha256 from public.avisos_legales "
        "where vigente_hasta is null order by vigente_desde limit 1"
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("pipeline_e2e_entorno_invalido")
    return str(fila[0]), str(fila[1])


def _leer_perfil(cur: Any) -> tuple[str, str]:
    cur.execute(
        "select id, clave from antifraude.perfiles_ejecucion "
        "where clave = %s and estado = 'vigente' limit 1",
        (PERFIL_VIGENTE,),
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("pipeline_e2e_perfil_vigente_ausente")
    return str(fila[0]), str(fila[1])


def _insertar_identidad(cur: Any, datos: DatosE2E) -> None:
    cur.execute(
        "insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) "
        "values('00000000-0000-0000-0000-000000000000',%s,'authenticated',"
        "'authenticated',%s,now(),now()) on conflict (id) do nothing",
        (datos.autor_id, datos.email_autor),
    )


def _sembrar_candidato(
    cur: Any, datos: DatosE2E, aviso: tuple[str, str], vector: list[float],
    modelo_id: str, perfil_id: str,
) -> None:
    """Reporte+evidencia anterior del mismo autor, con el vector compartido."""
    cur.execute(
        "insert into public.reportes(id,autor_id,ubicacion,precision_gps_m,"
        "capturado_en,recibido_en,aviso_legal_id,consentimiento_hash,origen_captura,"
        "cliente_version,creado_en) "
        "select %s,%s,extensions.st_setsrid(extensions.st_makepoint(%s,%s),4326)"
        "::extensions.geography,%s,now()-interval '1 second',now()-interval '1 second',%s,%s,"
        "'galeria',%s,now()-interval '1 second' "
        "on conflict (id) do nothing",
        (datos.candidato_reporte_id, datos.autor_id, UBICACION_LON, UBICACION_LAT,
         PRECISION_GPS_M, aviso[0], aviso[1], CLIENTE_VERSION),
    )
    sha = hashlib.sha256(b"pipeline-e2e-candidato").hexdigest()
    cur.execute(
        "insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,"
        "mime,tamano_bytes,ancho_px,alto_px,sha256_servidor,creado_en) "
        "values(%s,%s,'original',1,%s,%s,'image/jpeg',%s,%s,%s,%s,now()-interval '1 second') "
        "on conflict (id) do nothing",
        (datos.candidato_evidencia_id, datos.candidato_reporte_id, BUCKET_ORIGINALES,
         f"{datos.autor_id}/{datos.candidato_reporte_id}/{datos.candidato_evidencia_id}.jpg",
         len(b"pipeline-e2e-candidato"), ANCHO_MIN, ALTO_MIN, sha),
    )
    cur.execute(
        "select * from antifraude.fijar_embedding_ca5(%s,%s,%s,%s,%s::extensions.vector)",
        (datos.candidato_evidencia_id, modelo_id, perfil_id, REVISION_DINOV2,
         _vector_sql(vector)),
    )


def _vector_sql(vector: list[float]) -> str:
    return "[" + ",".join(repr(float(valor)) for valor in vector) + "]"


def _ingerir_reporte(
    cur: Any, datos: DatosE2E, aviso: tuple[str, str], imagen: bytes,
    ancho: int, alto: int,
) -> None:
    sha = hashlib.sha256(imagen).hexdigest()
    evidencias = [{
        "ruta_storage": datos.ruta_original,
        "mime": "image/jpeg",
        "tamano_bytes": len(imagen),
        "ancho_px": ancho,
        "alto_px": alto,
        "sha256_servidor": sha,
        "hash_cliente": sha,
        "orden": 1,
    }]
    cur.execute(
        "select set_config('request.jwt.claims', %s, true)",
        (json.dumps({"sub": datos.autor_id, "role": "authenticated"}),),
    )
    cur.execute("set local role authenticated")
    cur.execute(
        "select * from public.crear_reporte("
        "p_reporte_id => %s::uuid, p_ubicacion => %s::jsonb, "
        "p_precision_gps_m => %s::numeric, p_capturado_en => now(), "
        "p_aviso_legal_id => %s::uuid, p_consentimiento_hash => %s, "
        "p_cliente_version => %s, p_evidencias => %s::jsonb, "
        "p_origen_captura => %s::public.origen_captura)",
        (datos.reporte_id, json.dumps({"lon": UBICACION_LON, "lat": UBICACION_LAT}),
         PRECISION_GPS_M, aviso[0], aviso[1], CLIENTE_VERSION,
         json.dumps(evidencias), ORIGEN_CAPTURA),
    )
    cur.execute("reset role")
    cur.execute("select set_config('request.jwt.claims', '', true)")


def _leer_ids_ingesta(cur: Any, datos: DatosE2E) -> tuple[str, str]:
    cur.execute(
        "select e.id::text, a.id::text from public.evidencias e "
        "join public.analisis a on a.reporte_id = e.reporte_id "
        "where e.reporte_id = %s and e.tipo = 'original' "
        "order by e.orden, e.id limit 1",
        (datos.reporte_id,),
    )
    fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("pipeline_e2e_ingesta_incompleta")
    return str(fila[0]), str(fila[1])


def _verificar_base_limpia(cur: Any, datos: DatosE2E) -> None:
    """Falla si el fixture ya está en la base: hay que rehacerla antes de correr."""
    cur.execute("select count(*) from public.reportes where id in (%s,%s)",
                (datos.reporte_id, datos.candidato_reporte_id))
    if cur.fetchone()[0]:
        raise ErrorE2E("pipeline_e2e_base_no_limpia")


def preparar(
    conexion_owner: Any, storage: Any, datos: DatosE2E, *,
    imagen: Path, modelo_id: str, perfil_id: str, worker_id: str,
) -> tuple[DatosE2E, bytes, int, int, str, str]:
    """Deja el expediente completo y devuelve (datos, bytes, ancho, alto, ev_id, analisis_id)."""
    imagen_bytes, ancho, alto = comprimir_imagen(imagen)
    vector = vector_determinista(imagen_bytes)
    try:
        # `crear_reporte` exige el original ya en Storage con su tamaño
        # (evidencia_no_subida): se sube antes de la ingesta y fuera de la
        # transacción. Sobrescribe: la base desechable puede rehacerse con la misma ruta.
        storage.subir_objeto(
            BUCKET_ORIGINALES, datos.ruta_original, imagen_bytes, "image/jpeg",
            sobrescribir=True,
        )
        with conexion_owner.cursor() as cur:
            _verificar_base_limpia(cur, datos)
            aviso = _leer_aviso(cur)
            perfil_id_real, _clave = _leer_perfil(cur)
            if perfil_id_real != perfil_id:
                raise ErrorE2E("pipeline_e2e_perfil_vigente_ausente")
            _insertar_identidad(cur, datos)
            _sembrar_candidato(cur, datos, aviso, vector, modelo_id, perfil_id)
            _ingerir_reporte(cur, datos, aviso, imagen_bytes, ancho, alto)
            evidencia_id, analisis_id = _leer_ids_ingesta(cur, datos)
    except ErrorE2E:
        conexion_owner.rollback()
        raise
    except Exception as exc:  # noqa: BLE001
        conexion_owner.rollback()
        log.warning(
            "pipeline_e2e_preparar_fallida clase=%s sqlstate=%s mensaje=%s",
            type(exc).__name__, getattr(exc, "sqlstate", "-"),
            str(getattr(getattr(exc, "diag", None), "message_primary", "") or "")[:200],
        )
        raise ErrorE2E("pipeline_e2e_entorno_invalido") from exc
    conexion_owner.commit()
    return datos, imagen_bytes, ancho, alto, evidencia_id, analisis_id


def habilitar_rol_worker(conexion_owner: Any) -> None:
    """Habilita `SET ROLE qtpillo_worker` en la base local desechable del arnés."""
    with conexion_owner.cursor() as cur:
        cur.execute("grant qtpillo_worker to current_user with set true")
    conexion_owner.commit()


def limpiar(conexion_owner: Any, storage: Any, datos: DatosE2E,
            evidencia_id: str | None, analisis_id: str | None) -> None:
    """Best-effort: borra lo borrable del fixture y los objetos de Storage.

    La cadena de custodia y los reportes son inmutables; el arnés se apoya en
    `db:reset` por corrida. Aquí solo se liberan scores, etapas, embeddings y
    derivadas para no dejar estado administrativo colgado.
    """
    try:
        with conexion_owner.cursor() as cur:
            if analisis_id is not None:
                cur.execute("delete from antifraude.scores where analisis_id=%s", (analisis_id,))
                cur.execute("delete from antifraude.scores_evidencia where analisis_id=%s", (analisis_id,))
                cur.execute("delete from antifraude.senales_antifraude where analisis_id=%s", (analisis_id,))
                cur.execute("delete from public.analisis_etapas where analisis_id=%s", (analisis_id,))
                cur.execute("delete from public.contexto_reporte where reporte_id=%s", (datos.reporte_id,))
                cur.execute("delete from public.analisis where id=%s", (analisis_id,))
            cur.execute(
                "delete from antifraude.evidencia_embeddings where evidencia_id in (%s,%s)",
                (datos.candidato_evidencia_id, evidencia_id) if evidencia_id else
                (datos.candidato_evidencia_id, datos.candidato_evidencia_id),
            )
        conexion_owner.commit()
    except Exception:  # noqa: BLE001
        conexion_owner.rollback()
    try:
        storage.borrar_derivada(BUCKET_ORIGINALES, datos.ruta_original)
    except Exception:  # noqa: BLE001
        pass


__all__ = [
    "ANCHO_MIN",
    "ALTO_MIN",
    "BUCKET_DERIVADAS",
    "BUCKET_ORIGINALES",
    "CLIENTE_VERSION",
    "DatosE2E",
    "ErrorE2E",
    "IMAGEN_DEFAULT",
    "LIMITE_BYTES",
    "ORIGEN_CAPTURA",
    "PERFIL_VIGENTE",
    "REVISION_DINOV2",
    "comprimir_imagen",
    "datos_para",
    "habilitar_rol_worker",
    "limpiar",
    "preparar",
]
