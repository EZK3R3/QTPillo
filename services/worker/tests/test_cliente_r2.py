"""Cliente R2 sobre httpx (RD-08, RD-10): firma verificable por el servidor, reintentos, errores sin secretos."""
from __future__ import annotations

import hashlib
from datetime import UTC, datetime

import httpx
import pytest

from qtpillo_worker.adaptadores.objetos.r2 import (
    ClienteR2,
    ConfiguracionR2,
    ConfiguracionR2Invalida,
    ErrorR2,
    validar_clave,
)
from r2_falso import BUCKET, CUENTA, ID_CLAVE, ServidorR2Falso
from r2_falso import SECRETO


def _cliente(servidor: ServidorR2Falso, esperas: list[float] | None = None, **opciones) -> ClienteR2:
    configuracion = ConfiguracionR2(CUENTA, BUCKET, ID_CLAVE, SECRETO)
    return ClienteR2(configuracion, transporte=servidor.transporte(),
                     dormir=(esperas.append if esperas is not None else (lambda _s: None)),
                     reloj=lambda: datetime(2026, 10, 1, 12, 0, tzinfo=UTC), **opciones)


def test_put_head_get_delete_con_firma_verificada_por_el_servidor():
    servidor = ServidorR2Falso()
    with _cliente(servidor) as cliente:
        contenido = b'{"contrato":"caso_entrenamiento.v1"}'
        etag = cliente.poner("casos/v1/abc.json", contenido, tipo_contenido="application/json")
        assert etag == hashlib.md5(contenido).hexdigest()
        meta = cliente.metadatos("casos/v1/abc.json")
        assert meta is not None and meta.tamano == len(contenido)
        assert meta.sha256 == hashlib.sha256(contenido).hexdigest()
        assert meta.tipo_contenido == "application/json"
        assert cliente.obtener("casos/v1/abc.json") == contenido
        cliente.borrar("casos/v1/abc.json")
        assert cliente.metadatos("casos/v1/abc.json") is None
        assert cliente.obtener("casos/v1/abc.json") is None
        cliente.borrar("casos/v1/abc.json")  # idempotente
    assert [m for m, _ in servidor.llamadas] == ["PUT", "HEAD", "GET", "DELETE", "HEAD", "GET", "DELETE"]


def test_clave_con_caracteres_especiales_viaja_en_su_forma_canonica():
    servidor = ServidorR2Falso()
    with _cliente(servidor) as cliente:
        cliente.poner("comprobaciones/a b+c~ñ.txt", b"x", tipo_contenido="text/plain")
    assert servidor.claves() == ["comprobaciones/a b+c~ñ.txt"]


def test_sha256_declarado_distinto_del_contenido_se_rechaza_sin_red():
    servidor = ServidorR2Falso()
    with _cliente(servidor) as cliente, pytest.raises(ValueError):
        cliente.poner("imagenes/v1/x.jpg", b"abc", tipo_contenido="image/jpeg", sha256="0" * 64)
    assert servidor.llamadas == []


def test_reintenta_tres_veces_5xx_429_y_red_con_espera_exponencial():
    servidor = ServidorR2Falso(fallos=[503, 429, httpx.ConnectError("caída")])
    esperas: list[float] = []
    with _cliente(servidor, esperas) as cliente:
        cliente.poner("casos/v1/r.json", b"{}", tipo_contenido="application/json")
    assert esperas == [0.5, 1.0, 2.0]
    assert servidor.claves() == ["casos/v1/r.json"]


def test_agota_los_reintentos_y_falla_como_transitorio():
    servidor = ServidorR2Falso(fallos=[500, 502, 503, 504])
    with _cliente(servidor) as cliente, pytest.raises(ErrorR2) as error:
        cliente.metadatos("casos/v1/r.json")
    assert error.value.transitorio and error.value.estado == 504
    assert len(servidor.llamadas) == 4


def test_red_caida_tras_los_reintentos():
    servidor = ServidorR2Falso(fallos=[httpx.ReadTimeout("t")] * 4)
    with _cliente(servidor) as cliente, pytest.raises(ErrorR2) as error:
        cliente.obtener("casos/v1/r.json")
    assert error.value.transitorio and "ReadTimeout" in str(error.value)


def test_4xx_no_se_reintenta_y_el_error_no_lleva_secretos_ni_la_clave_completa():
    servidor = ServidorR2Falso(fallos=[403])
    with _cliente(servidor) as cliente, pytest.raises(ErrorR2) as error:
        cliente.poner("casos/v1/" + "a" * 64 + ".json", b"{}", tipo_contenido="application/json")
    assert len(servidor.llamadas) == 1
    texto = str(error.value)
    assert error.value.estado == 403 and not error.value.transitorio
    assert SECRETO not in texto and ID_CLAVE not in texto and "a" * 64 not in texto
    assert "casos/" in texto


def test_sin_redirecciones():
    def atender(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(301, headers={"location": "https://otro.example.com/"})

    configuracion = ConfiguracionR2(CUENTA, BUCKET, ID_CLAVE, SECRETO)
    with ClienteR2(configuracion, transporte=httpx.MockTransport(atender), dormir=lambda _s: None) as cliente:
        with pytest.raises(ErrorR2) as error:
            cliente.obtener("casos/v1/r.json")
    assert "redirección" in str(error.value)


def test_secreto_distinto_da_firma_rechazada_por_el_servidor():
    servidor = ServidorR2Falso(secreto="otro-secreto")
    with _cliente(servidor) as cliente, pytest.raises(AssertionError, match="SignatureDoesNotMatch"):
        cliente.metadatos("casos/v1/r.json")


@pytest.mark.parametrize("clave", ["", "/casos/x", "casos//x", "casos/../x", "casos/./x", "a\nb", "x" * 1025])
def test_claves_invalidas_se_rechazan(clave):
    with pytest.raises(ValueError):
        validar_clave(clave)


def test_configuracion_valida_formas_y_nunca_muestra_credenciales():
    configuracion = ConfiguracionR2(CUENTA, BUCKET, ID_CLAVE, SECRETO)
    assert configuracion.host == f"{CUENTA}.r2.cloudflarestorage.com"
    texto = repr(configuracion) + repr(ClienteR2(configuracion, transporte=ServidorR2Falso().transporte()))
    assert SECRETO not in texto and ID_CLAVE not in texto
    for argumentos in ((CUENTA.upper(), BUCKET), ("corta", BUCKET), (CUENTA, "Bucket_Mayus"), (CUENTA, "ab")):
        with pytest.raises(ConfiguracionR2Invalida):
            ConfiguracionR2(*argumentos, ID_CLAVE, SECRETO)
    with pytest.raises(ConfiguracionR2Invalida):
        ConfiguracionR2(CUENTA, BUCKET, "", SECRETO)
    with pytest.raises(ConfiguracionR2Invalida):
        ConfiguracionR2(CUENTA, BUCKET, ID_CLAVE, "con espacio")


@pytest.mark.parametrize("alcance, ajenos, esperado", [
    ("bucket", set(), (403, "AccessDenied")),
    ("cuenta", set(), (404, "NoSuchBucket")),
    ("cuenta", {"qtpillo-alcance-temporal"}, (200, None)),
])
def test_sondear_otro_bucket_devuelve_estado_y_codigo_sin_lanzar(alcance, ajenos, esperado):
    servidor = ServidorR2Falso(alcance=alcance, buckets_ajenos=ajenos)
    with _cliente(servidor) as cliente:
        assert cliente.sondear_bucket("qtpillo-alcance-temporal", "comprobaciones/a.txt", b"x") == esperado
    metodos = [m for m, _, _ in servidor.ajenas]
    assert metodos == (["PUT", "DELETE"] if esperado[0] == 200 else ["PUT"])
    assert servidor.claves() == []


def test_sondear_exige_otro_bucket_valido():
    with _cliente(ServidorR2Falso()) as cliente:
        for bucket in (BUCKET, "Mal_Nombre", ""):
            with pytest.raises(ValueError):
                cliente.sondear_bucket(bucket, "comprobaciones/a.txt", b"x")
