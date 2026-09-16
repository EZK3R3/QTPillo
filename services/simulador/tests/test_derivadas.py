"""Derivadas sintéticas: JPEG fijo, rutas solo por id, conflicto de Storage y filas."""

from __future__ import annotations

import hashlib

import httpx
import pytest
from dobles_simulador import EVIDENCIA_IDS

from qtpillo_simulador import derivadas


def test_jpeg_sintetico_fijo():
    assert derivadas.JPEG_SINTETICO[:3] == b"\xff\xd8\xff" and derivadas.JPEG_SINTETICO[-2:] == b"\xff\xd9"
    assert derivadas.TAMANO_BYTES == 283
    assert derivadas.SHA256_JPEG == hashlib.sha256(derivadas.JPEG_SINTETICO).hexdigest()
    assert derivadas.SHA256_JPEG == "251b730fc289e8eff7766e7e601c55f475d4bfd9b42adea60613222761e8c06d"


def test_ruta_solo_con_el_id_de_la_evidencia():
    ev = EVIDENCIA_IDS[0]
    assert derivadas.ruta_derivada(ev, "redactada") == f"{ev}/{ev}/{ev}_redactada.jpg"
    assert derivadas.ruta_derivada(ev, "miniatura") == f"{ev}/{ev}/{ev}_miniatura.jpg"
    with pytest.raises(ValueError):
        derivadas.ruta_derivada("no-uuid", "redactada")
    with pytest.raises(ValueError):
        derivadas.ruta_derivada(ev, "mapa_forense")


def test_filas_derivadas_cumplen_el_contrato_de_evidencias():
    filas = derivadas.filas_derivadas([{"id": EVIDENCIA_IDS[0], "orden": 1}, {"id": EVIDENCIA_IDS[1], "orden": 2}], "m-1")
    assert [(f["tipo"], f["orden"]) for f in filas] == [("redactada", 1), ("miniatura", 1), ("redactada", 2), ("miniatura", 2)]
    for fila in filas:
        assert fila["mime"] == "image/jpeg" and 1 <= fila["tamano_bytes"] <= 2097152
        assert fila["derivada_de"] in EVIDENCIA_IDS and fila["modelo_id"] == "m-1"
        assert fila["regiones_redactadas"] == [] and fila["ancho_px"] == fila["alto_px"] == 16


@pytest.mark.parametrize("estado,cuerpo,esperado", [
    (200, {"Key": "x"}, "creada"),
    (409, {"statusCode": "409", "error": "Duplicate", "message": "exists"}, "existente"),
    (400, {"statusCode": "409", "error": "Duplicate", "message": "exists"}, "existente"),
])
def test_subida_creada_o_existente(estado, cuerpo, esperado):
    vistos: list[httpx.Request] = []

    def manejador(request: httpx.Request) -> httpx.Response:
        vistos.append(request)
        return httpx.Response(estado, json=cuerpo)

    with httpx.Client(transport=httpx.MockTransport(manejador)) as cliente:
        resultado = derivadas.subir_derivada(cliente, "https://tbfavkyhghnxzjtbtedt.supabase.co/", "srk", "a/b/c.jpg")
    assert resultado == esperado
    peticion = vistos[0]
    assert peticion.method == "POST"
    assert peticion.url.path == "/storage/v1/object/evidencias-derivadas/a/b/c.jpg"
    assert peticion.headers["Authorization"] == "Bearer srk" and peticion.headers["apikey"] == "srk"
    assert peticion.headers["x-upsert"] == "false" and peticion.content == derivadas.JPEG_SINTETICO


def test_error_de_storage_es_excepcion():
    with httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(500, json={"message": "boom"}))) as cliente:
        with pytest.raises(derivadas.StorageNoDisponible):
            derivadas.subir_derivada(cliente, "https://tbfavkyhghnxzjtbtedt.supabase.co", "srk", "a/b/c.jpg")


def test_el_modulo_no_conoce_sql():
    import inspect

    fuente = inspect.getsource(derivadas)
    assert "psycopg" not in fuente and "insert into" not in fuente.lower()
