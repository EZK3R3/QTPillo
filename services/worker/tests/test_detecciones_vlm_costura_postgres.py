"""Detecciones VLM no objetivo — costura productiva contra PostgreSQL local.

Heurística `corrección urgente`: se reproduce la costura con la forma real de la base
y la conexión como en producción (rol `qtpillo_worker`, sin BYPASSRLS).

Escenario (producción, 2026-10-02): `registrar_detecciones_vlm` abría la fase con
`delete from public.vehiculos_reporte … es_objetivo = false` para ser idempotente, pero
`qtpillo_worker` solo tiene SELECT, INSERT y UPDATE sobre la tabla: la fase moría con
`permission denied for table vehiculos_reporte` (42501) en cada corrida y ningún
vehículo no objetivo llegaba a la base. La fase es ahora un solo INSERT … SELECT con
`not exists`: la primera escritura gana y el reintento conserva las filas.
"""

from __future__ import annotations

import json
import os
from uuid import uuid4

import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio

_VALIDADOR = "22222222-2222-4222-8222-222222222222"


def _conexion_worker_local(database_url: str):
    """Conecta como postgres y baja al rol del worker, como la conexión de producción."""
    import psycopg

    conexion = psycopg.connect(database_url)
    with conexion.cursor() as cur:
        cur.execute(
            "select set_config('request.jwt.claims', %s, false)",
            (json.dumps({"sub": _VALIDADOR, "role": "authenticated"}),),
        )
        cur.execute("grant qtpillo_worker to postgres")
        cur.execute("set role qtpillo_worker")
    conexion.commit()
    return conexion


@pytest.mark.integracion
def test_detecciones_no_objetivo_se_persisten_y_el_reintento_las_conserva():
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")

    import psycopg

    reporte_id = str(uuid4())
    evidencia_id = str(uuid4())
    try:
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("select id::text, sha256 from public.avisos_legales "
                            "where vigente_hasta is null limit 1")
                aviso_id, aviso_sha256 = cur.fetchone()
                cur.execute("select codigo_dane from public.ciudades where activa "
                            "order by codigo_dane limit 1")
                ciudad_id = cur.fetchone()[0]
                # Con los stubs de PostGIS del arnés el punto es texto (adapt_postgis.sed).
                cur.execute("select to_regtype('extensions.geography') is not null")
                punto = "::extensions.geography" if cur.fetchone()[0] else ""
                cur.execute(
                    f"""
                    insert into public.reportes
                      (id, autor_id, ubicacion, ciudad_id, capturado_en,
                       aviso_legal_id, consentimiento_hash, origen_captura, cliente_version)
                    values (%s, %s,
                            extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326){punto},
                            %s, now(), %s, %s, 'galeria', 'detecciones-vlm-e2e')
                    """,
                    (reporte_id, _VALIDADOR, ciudad_id, aviso_id, aviso_sha256),
                )
                sha = "b" * 64
                ruta = f"00000000-0000-0000-0000-000000000001/{reporte_id}/{evidencia_id}.png"
                cur.execute(
                    """
                    insert into public.evidencias
                      (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                       tamano_bytes, ancho_px, alto_px, sha256_servidor, hash_cliente)
                    values (%s, %s, 'original', 1, 'evidencias-originales', %s,
                            'image/png', 128, 128, 128, %s, %s)
                    """,
                    (evidencia_id, reporte_id, ruta, sha, sha),
                )

        # La costura vieja: el DELETE como qtpillo_worker es 42501.
        conexion = _conexion_worker_local(database_url)
        try:
            with conexion.cursor() as cur:
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    cur.execute(
                        "delete from public.vehiculos_reporte where reporte_id = %s "
                        "and evidencia_id = %s and es_objetivo = false",
                        (reporte_id, evidencia_id),
                    )
            conexion.rollback()
        finally:
            conexion.close()

        repo = PostgresRepositorio(database_url, connect=_conexion_worker_local)
        detecciones = [
            {"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.9},
            {"clase": "bus", "bbox": [0.5, 0.5, 0.2, 0.3], "confianza": 0.8},
            {"clase": "persona", "bbox": [0.0, 0.0, 0.1, 0.1], "confianza": 0.7},
        ]
        primero = repo.registrar_detecciones_vlm(reporte_id, evidencia_id, detecciones, None)
        assert primero == {"estado": "registradas", "n": 2}

        # Reintento con otra salida del VLM: la primera escritura gana.
        segundo = repo.registrar_detecciones_vlm(
            reporte_id, evidencia_id, [{"clase": "camion", "bbox": [0.2, 0.2, 0.2, 0.2]}], None,
        )
        assert segundo == {"estado": "registradas", "n": 0, "previas_conservadas": True}

        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute(
                    "select tipo_vehiculo::text, bbox from public.vehiculos_reporte "
                    "where reporte_id = %s and evidencia_id = %s and not es_objetivo "
                    "order by tipo_vehiculo::text",
                    (reporte_id, evidencia_id),
                )
                filas = cur.fetchall()
        assert [tipo for tipo, _ in filas] == ["bus", "moto"]
        assert [0.1, 0.2, 0.3, 0.4] in [bbox for _, bbox in filas]
    finally:
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("delete from public.vehiculos_reporte where reporte_id = %s",
                            (reporte_id,))
                cur.execute("update public.evidencias set purgado_en = now() where reporte_id = %s",
                            (reporte_id,))
