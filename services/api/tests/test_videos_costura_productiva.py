"""T6 — costura productiva del adaptador API ↔ PostgREST/DB real (CA-backoffice-visor-secuencia).

Opt-in (`QTPILLO_API_TEST_INTEGRACION=1`): usa PostgREST y Postgres LOCALES reales (`supabase start`), con un JWT
de validador firmado con el secreto local. Siembra un reporte con clip y fotogramas por psycopg (como el trigger
exige) y ejerce el adaptador `RepositorioPostgrest` de punta a punta: secuencia, acceso a fotograma, solicitud,
reutilización, url vigente y vencida. No es un gate por defecto (marcador `integracion`).

Env requerido:
  QTPILLO_TEST_DB_URL       postgresql://... local
  QTPILLO_TEST_SUPABASE_URL http://127.0.0.1:54321
  QTPILLO_TEST_ANON_KEY     anon key local
  QTPILLO_TEST_JWT_SECRET   secreto HS256 de GoTrue local
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import uuid

import pytest

from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario

pytestmark = pytest.mark.integracion

VALIDADOR = uuid.UUID("22222222-2222-4222-8222-222222222222")
CIUDADANO = uuid.UUID("11111111-1111-4111-8111-111111111111")


def _b64(datos: bytes) -> str:
    return base64.urlsafe_b64encode(datos).rstrip(b"=").decode()


def _jwt(secreto: str, sub: uuid.UUID) -> str:
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = _b64(json.dumps({"sub": str(sub), "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 3600}).encode())
    firma = _b64(hmac.new(secreto.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{firma}"


def _usuario(sub: uuid.UUID, secreto: str) -> Usuario:
    return Usuario(uid=sub, anonimo=False, jwt=_jwt(secreto, sub), claims={"sub": str(sub), "role": "authenticated"})


def _entorno() -> dict[str, str]:
    claves = ("QTPILLO_TEST_DB_URL", "QTPILLO_TEST_SUPABASE_URL", "QTPILLO_TEST_ANON_KEY", "QTPILLO_TEST_JWT_SECRET")
    valores = {clave: os.environ.get(clave, "") for clave in claves}
    if not os.environ.get("QTPILLO_API_TEST_INTEGRACION") or not all(valores.values()):
        pytest.skip("costura API: define QTPILLO_API_TEST_INTEGRACION=1 y las QTPILLO_TEST_* locales")
    return valores


def _sembrar(db_url: str) -> str:
    import psycopg

    reporte = str(uuid.uuid4())
    clip_file = str(uuid.uuid4())
    with psycopg.connect(db_url) as conexion, conexion.cursor() as cur:
        cur.execute("select id, sha256 from public.avisos_legales where vigente_hasta is null order by version desc limit 1")
        aviso_id, sha = cur.fetchone()
        cur.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": str(CIUDADANO), "role": "authenticated"}),))
        cur.execute(
            "insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, origen_captura) "
            "values (%s, %s, st_setsrid(st_makepoint(-75.5, 6.2), 4326)::geography, %s, %s, 'live')",
            (reporte, str(CIUDADANO), str(aviso_id), sha),
        )
        cur.execute(
            "insert into public.reportes_clips (reporte_id, ruta_storage, ruta_sha256, sha256_servidor, tamano_bytes, mime, duracion_s, estado) "
            "values (%s, %s, 'ruta-sha', repeat('a',64), 1000, 'video/mp4', 10, 'procesado')",
            (reporte, f"{CIUDADANO}/{reporte}/{clip_file}.mp4"),
        )
        for i in range(5):
            cur.execute(
                "insert into public.clips_fotogramas (reporte_id, tipo, indice, ruta_storage, sha256, tamano_bytes, ancho_px, alto_px) "
                "values (%s, 'clave', %s, %s, repeat('b',64), 1000, 640, 480)",
                (reporte, i, f"{CIUDADANO}/{reporte}/{uuid.uuid4()}_clave_{i}.jpg"),
            )
        conexion.commit()
    return reporte


def test_costura_adaptador_secuencia_y_video_temporal() -> None:
    env = _entorno()
    reporte = uuid.UUID(_sembrar(env["QTPILLO_TEST_DB_URL"]))
    repo = RepositorioPostgrest(env["QTPILLO_TEST_SUPABASE_URL"], env["QTPILLO_TEST_ANON_KEY"])
    validador = _usuario(VALIDADOR, env["QTPILLO_TEST_JWT_SECRET"])

    secuencia = repo.leer_secuencia_clip(validador, reporte)
    assert secuencia["estado_clip"] == "procesado"
    assert len(secuencia["fotogramas"]) == 5

    acceso = repo.registrar_acceso_fotograma_clip(validador, uuid.UUID(secuencia["fotogramas"][0]["id"]))
    assert acceso.bucket == "evidencias-derivadas" and acceso.ttl_segundos == 300

    primera = repo.solicitar_video_temporal(validador, reporte)
    assert primera.estado == "pendiente" and primera.reutilizada is False
    segunda = repo.solicitar_video_temporal(validador, reporte)
    assert segunda.solicitud_id == primera.solicitud_id and segunda.reutilizada is True

    # No validador: denegado.
    with pytest.raises(ErrorDominio) as exc:
        repo.solicitar_video_temporal(_usuario(CIUDADANO, env["QTPILLO_TEST_JWT_SECRET"]), reporte)
    assert exc.value.code == "no_autorizado"

    # Listo/vigente y vencida.
    import psycopg

    with psycopg.connect(env["QTPILLO_TEST_DB_URL"]) as conexion, conexion.cursor() as cur:
        cur.execute("update public.clips_videos_temporales set estado='listo', expira_en=now()+interval '15 min' where id=%s", (str(primera.solicitud_id),))
        conexion.commit()
    url = repo.url_video_temporal(validador, primera.solicitud_id)
    assert url.bucket == "evidencias-videos-temporales" and url.ttl_segundos <= 300

    with psycopg.connect(env["QTPILLO_TEST_DB_URL"]) as conexion, conexion.cursor() as cur:
        cur.execute("update public.clips_videos_temporales set expira_en=now()-interval '1 min' where id=%s", (str(primera.solicitud_id),))
        conexion.commit()
    with pytest.raises(ErrorDominio) as vencida:
        repo.url_video_temporal(validador, primera.solicitud_id)
    assert vencida.value.code == "video_vencido"
