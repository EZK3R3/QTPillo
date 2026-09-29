"""HF-coherencia-senales-score — costura productiva contra PostgreSQL local.

Heurística `corrección urgente` (#6571): se reproduce la COSTURA PRODUCTIVA con
la forma real de la base y conexiones como producción (rol `qtpillo_worker`),
no solo el unit del arreglo.

Escenario (QTP-2026-001430): una corrida reintentada persiste un snapshot
divergente. El BEFORE INSERT row-level de `antifraude.scores_evidencia_coherente`
se ejecuta AUNQUE la fila se descarte por `on conflict do nothing`, así que el
segundo intento moría con `senales_evaluadas_incoherente` (P0001) al comparar su
recálculo contra las señales first-write-wins del intento previo. Con la
reconciliación por par y la fase única el reintento pasa y deja el snapshot
coherente.
"""

from __future__ import annotations

import json
import os
from uuid import uuid4

import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio


def _conexion_worker_local(database_url: str):
    """Conecta como postgres con un JWT local de validador, luego rol del worker."""
    import psycopg

    conexion = psycopg.connect(database_url)
    with conexion.cursor() as cur:
        cur.execute(
            "select set_config('request.jwt.claims', %s, false)",
            (json.dumps({"sub": "22222222-2222-4222-8222-222222222222",
                         "role": "authenticated"}),),
        )
        cur.execute("grant qtpillo_worker to postgres")
        cur.execute("set role qtpillo_worker")
    conexion.commit()
    return conexion


def _senal(clave, familia, *, continuo, peso, puntaje, valor_bool=True):
    return {
        "familia": familia, "clave": clave, "estado_evaluacion": "evaluada",
        "motivo_omision": None,
        "valor": float(puntaje) if continuo else None,
        "valor_bool": None if continuo else valor_bool,
        "puntaje": puntaje, "confianza": 1.0,
        "peso_nominal": peso, "peso": peso,
        "umbral_aplicado": None, "modelo_id": None,
        "explicacion": "costura productiva de reconciliación", "detalle": {},
    }


#: Intento 1: siete señales evaluadas (peso 1/7, puntaje 42 → score_bruto 42).
_INTENTO_1 = [
    ("exif_consistente", "metadatos", False),
    ("hash_coincide", "hash_cliente", False),
    ("c2pa_valida", "procedencia", False),
    ("calidad_imagen", "calidad", True),
    ("clima_coherente", "contexto", False),
    ("gps_en_ciudad", "gps_hora", False),
    ("hora_vs_sol", "gps_hora", True),
]

#: Intento 2: cae `hora_vs_sol` (peso 1/6, puntaje 48 → score_bruto 48) y
#: `exif_consistente` se reevalúa a falso: el reintento corrige lo persistido.
_INTENTO_2 = [
    ("exif_consistente", "metadatos", False),
    ("hash_coincide", "hash_cliente", False),
    ("c2pa_valida", "procedencia", False),
    ("calidad_imagen", "calidad", True),
    ("clima_coherente", "contexto", False),
    ("gps_en_ciudad", "gps_hora", False),
]


def _payload(definiciones, *, peso, puntaje, exif_bool):
    senales = []
    for clave, familia, continuo in definiciones:
        valor_bool = exif_bool if clave == "exif_consistente" else True
        senales.append(_senal(clave, familia, continuo=continuo, peso=peso,
                              puntaje=puntaje, valor_bool=valor_bool))
    return {
        "evidencia_id": None,  # se completa en el test
        "senales": senales,
        "score_bruto": puntaje, "score": puntaje, "decision_umbral": "revisar",
        "probabilidad_plagio": None, "vetos_aplicados": [],
        "senales_evaluadas": len(senales), "senales_omitidas": [],
        "confianza_media": 1.0,
    }


@pytest.mark.integracion
def test_reintento_divergente_persiste_coherente_contra_el_trigger_real():
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")

    import psycopg

    reporte_id = str(uuid4())
    evidencia_id = str(uuid4())
    analisis_id = None
    try:
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("select id::text from auth.users where id = %s",
                            ("22222222-2222-4222-8222-222222222222",))
                autor_id = cur.fetchone()[0]
                cur.execute("select id::text, sha256 from public.avisos_legales "
                            "where vigente_hasta is null limit 1")
                aviso_id, aviso_sha256 = cur.fetchone()
                cur.execute("select codigo_dane from public.ciudades where activa "
                            "order by codigo_dane limit 1")
                ciudad_id = cur.fetchone()[0]
                cur.execute("select id::text from antifraude.perfiles_ejecucion "
                            "where clave = 'perfil-2026-09-v13'")
                perfil_id = cur.fetchone()[0]
                cur.execute(
                    """
                    insert into public.reportes
                      (id, autor_id, ubicacion, ciudad_id, capturado_en,
                       aviso_legal_id, consentimiento_hash, origen_captura, cliente_version)
                    values (%s, %s,
                            extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography,
                            %s, now(), %s, %s, 'galeria', 'reconciliacion-e2e')
                    """,
                    (reporte_id, autor_id, ciudad_id, aviso_id, aviso_sha256),
                )
                sha = "a" * 64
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
                cur.execute(
                    "insert into public.analisis (reporte_id, version, perfil_ejecucion_id) "
                    "values (%s, 1, %s) returning id",
                    (reporte_id, perfil_id),
                )
                analisis_id = str(cur.fetchone()[0])

        repo = PostgresRepositorio(database_url, connect=_conexion_worker_local)

        intento_1 = _payload(_INTENTO_1, peso=0.1429, puntaje=42, exif_bool=True)
        intento_1["evidencia_id"] = evidencia_id
        repo.escribir_senales_y_scores_evidencia(analisis_id, [intento_1])

        # Reproduce la costura vieja: el INSERT descartado por el árbitro igual
        # dispara el BEFORE INSERT y el trigger compara contra las 7 señales
        # persistidas. Debe fallar (es el bug que el hotfix elimina).
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                with pytest.raises(Exception) as capturado:
                    cur.execute(
                        """
                        insert into antifraude.scores_evidencia
                          (analisis_id,evidencia_id,score_bruto,score,decision_umbral,
                           probabilidad_plagio,vetos_aplicados,senales_evaluadas,
                           senales_omitidas,confianza_media)
                        values (%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s::jsonb,%s)
                        on conflict (analisis_id,evidencia_id) do nothing
                        """,
                        (analisis_id, evidencia_id, 48, 48, "revisar", None,
                         "[]", 6, "[]", 1.0),
                    )
        assert "senales_evaluadas_incoherente" in str(capturado.value)

        # Con la reconciliación + fase única el reintento divergente pasa.
        intento_2 = _payload(_INTENTO_2, peso=0.1667, puntaje=48, exif_bool=False)
        intento_2["evidencia_id"] = evidencia_id
        repo.escribir_senales_y_scores_evidencia(analisis_id, [intento_2])

        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute(
                    "select count(*), count(*) filter (where estado_evaluacion = 'evaluada') "
                    "from antifraude.senales_antifraude where analisis_id = %s and evidencia_id = %s",
                    (analisis_id, evidencia_id),
                )
                assert cur.fetchone() == (6, 6)
                cur.execute(
                    "select valor_bool from antifraude.senales_antifraude "
                    "where analisis_id = %s and evidencia_id = %s and clave = 'exif_consistente'",
                    (analisis_id, evidencia_id),
                )
                assert cur.fetchone()[0] is False
                cur.execute(
                    "select senales_evaluadas, score, decision_umbral "
                    "from antifraude.scores_evidencia where analisis_id = %s and evidencia_id = %s",
                    (analisis_id, evidencia_id),
                )
                senales_evaluadas, score, decision = cur.fetchone()
                assert senales_evaluadas == 6
                assert float(score) == 48.0
                assert decision == "revisar"
                cur.execute(
                    "select count(*) from antifraude.senales_antifraude "
                    "where analisis_id = %s and evidencia_id = %s and clave = 'hora_vs_sol'",
                    (analisis_id, evidencia_id),
                )
                assert cur.fetchone()[0] == 0
    finally:
        if analisis_id is not None:
            with psycopg.connect(database_url) as conexion:
                with conexion.cursor() as cur:
                    cur.execute("delete from antifraude.scores where analisis_id = %s",
                                (analisis_id,))
                    cur.execute("delete from antifraude.scores_evidencia where analisis_id = %s",
                                (analisis_id,))
                    cur.execute("delete from antifraude.senales_antifraude where analisis_id = %s",
                                (analisis_id,))
                    cur.execute("delete from public.analisis where id = %s", (analisis_id,))
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("update public.evidencias set purgado_en = now() where reporte_id = %s",
                            (reporte_id,))
