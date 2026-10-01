"""Firma SigV4 propia (RD-10): vectores oficiales de AWS y forma de la firma para R2.

Vectores:
- ``aws4_testsuite`` de AWS (copia publicada en botocore, ``tests/unit/auth/aws4_testsuite``): credencial
  ``AKIDEXAMPLE``, región ``us-east-1``, servicio ``service``, 2015-08-30T12:36:00Z. Se comprueban la solicitud
  canónica, la cadena a firmar y el encabezado ``Authorization`` exactos.
- Ejemplos de firma por encabezado de la API de S3 (GET con Range, PUT de ``test$file.text``, GET ``?lifecycle``,
  listado con ``max-keys`` y ``prefix``), credencial ``AKIAIOSFODNN7EXAMPLE``, 2013-05-24.
- Derivación de la clave de firma del ejemplo de AWS (20120215, us-east-1, iam).
"""
from __future__ import annotations

from datetime import UTC, datetime

import pytest

from qtpillo_worker.adaptadores.objetos import sigv4

SUITE = sigv4.Credenciales("AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY")
S3 = sigv4.Credenciales("AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")
MOMENTO_SUITE = "20150830T123600Z"
MOMENTO_S3 = "20130524T000000Z"
HOST_SUITE = "example.amazonaws.com"
HOST_S3 = "examplebucket.s3.amazonaws.com"
VACIO = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"


def _firma_suite(metodo, ruta, consulta, encabezados, cuerpo=b""):
    base = [("Host", HOST_SUITE), ("X-Amz-Date", MOMENTO_SUITE)]
    return sigv4.firmar(metodo, ruta, consulta, [*encabezados, *base], sigv4.hash_carga(cuerpo), SUITE,
                        region="us-east-1", servicio="service", momento=MOMENTO_SUITE)


# (nombre, método, ruta cruda, consulta cruda, encabezados extra, cuerpo, solicitud canónica, hash de la
#  cadena a firmar (cuarta línea del .sts), firma)
VECTORES_SUITE = [
    ("get-vanilla", "GET", "/", [], [], b"",
     "GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + VACIO,
     "bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63",
     "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"),
    ("get-vanilla-query-order-key-case", "GET", "/", [("Param2", "value2"), ("Param1", "value1")], [], b"",
     "GET\n/\nParam1=value1&Param2=value2\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\n"
     "host;x-amz-date\n" + VACIO,
     "816cd5b414d056048ba4f7c5386d6e0533120fb1fcfa93762cf0fc39e2cf19e0",
     "b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500"),
    ("get-unreserved", "GET", "/-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", [], [], b"",
     "GET\n/-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz\n\nhost:example.amazonaws.com\n"
     "x-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + VACIO,
     None, "07ef7494c76fa4850883e2b006601f940f8a34d404d0cfa977f52a65bbf5f24f"),
    ("get-utf8", "GET", "/ሴ", [], [], b"",
     "GET\n/%E1%88%B4\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + VACIO,
     None, "8318018e0b0f223aa2bbf98705b62bb787dc9c0e678f255a891fd03141be5d85"),
    ("get-vanilla-utf8-query", "GET", "/", [("ሴ", "bar")], [], b"",
     "GET\n/\n%E1%88%B4=bar\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + VACIO,
     None, "2cdec8eed098649ff3a119c94853b13c643bcf08f8b0a1d91e12c9027818dd04"),
    ("get-vanilla-query-unreserved", "GET", "/",
     [("-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
       "-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")], [], b"",
     None, None, "9c3e54bfcdf0b19771a7f523ee5669cdf59bc7cc0884027167c21bb143a40197"),
    ("get-header-value-trim", "GET", "/", [], [("My-Header1", " value1"), ("My-Header2", ' "a   b   c"')], b"",
     "GET\n/\n\nhost:example.amazonaws.com\nmy-header1:value1\nmy-header2:\"a b c\"\nx-amz-date:20150830T123600Z\n\n"
     "host;my-header1;my-header2;x-amz-date\n" + VACIO,
     "a726db9b0df21c14f559d0a978e563112acb1b9e05476f0a6a1c7d68f28605c7",
     "acc3ed3afb60bb290fc8d2dd0098b9911fcaa05412b367055dee359757a9c736"),
    ("post-vanilla", "POST", "/", [], [], b"", None, None,
     "5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b"),
    ("post-header-key-sort", "POST", "/", [], [("My-Header1", "value1")], b"",
     "POST\n/\n\nhost:example.amazonaws.com\nmy-header1:value1\nx-amz-date:20150830T123600Z\n\n"
     "host;my-header1;x-amz-date\n" + VACIO,
     None, "c5410059b04c1ee005303aed430f6e6645f61f4dc9e1461ec8f8916fdf18852c"),
    ("post-x-www-form-urlencoded", "POST", "/", [], [("Content-Type", "application/x-www-form-urlencoded")],
     b"Param1=value1",
     "POST\n/\n\ncontent-type:application/x-www-form-urlencoded\nhost:example.amazonaws.com\n"
     "x-amz-date:20150830T123600Z\n\ncontent-type;host;x-amz-date\n"
     "9095672bbd1f56dfc5b65f3e153adc8731a4a654192329106275f4c7b24d0b6e",
     "42a5e5bb34198acb3e84da4f085bb7927f2bc277ca766e6d19c73c2154021281",
     "ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a"),
    ("post-x-www-form-urlencoded-parameters", "POST", "/", [],
     [("Content-Type", "application/x-www-form-urlencoded; charset=utf8")], b"Param1=value1", None, None,
     "1a72ec8f64bd914b0e42e42607c7fbce7fb2c7465f63e3092b3b0d39fa77a6fe"),
]


@pytest.mark.parametrize("vector", VECTORES_SUITE, ids=[v[0] for v in VECTORES_SUITE])
def test_vectores_oficiales_aws4_testsuite(vector):
    _, metodo, ruta, consulta, encabezados, cuerpo, creq, resumen_creq, firma = vector
    resultado = _firma_suite(metodo, ruta, consulta, encabezados, cuerpo)
    if creq is not None:
        assert resultado.solicitud_canonica == creq
    lineas = resultado.cadena_a_firmar.split("\n")
    assert lineas[:3] == ["AWS4-HMAC-SHA256", MOMENTO_SUITE, "20150830/us-east-1/service/aws4_request"]
    if resumen_creq is not None:
        assert lineas[3] == resumen_creq
    assert resultado.autorizacion == (
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, "
        f"SignedHeaders={resultado.encabezados_firmados}, Signature={firma}")


def _firma_s3(metodo, ruta, consulta, encabezados, carga):
    return sigv4.firmar(metodo, ruta, consulta, {"host": HOST_S3, "x-amz-date": MOMENTO_S3,
                                                 "x-amz-content-sha256": carga, **encabezados},
                        carga, S3, region="us-east-1", servicio="s3", momento=MOMENTO_S3)


def test_ejemplo_s3_get_objeto_con_range():
    firma = _firma_s3("GET", "/test.txt", [], {"range": "bytes=0-9"}, VACIO)
    assert firma.encabezados_firmados == "host;range;x-amz-content-sha256;x-amz-date"
    assert firma.autorizacion.endswith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
    assert firma.alcance == "20130524/us-east-1/s3/aws4_request"


def test_ejemplo_s3_put_objeto_con_hash_del_cuerpo_y_uri_codificada():
    carga = sigv4.hash_carga(b"Welcome to Amazon S3.")
    assert carga == "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072"
    firma = _firma_s3("PUT", "/test$file.text", [], {
        "date": "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY"}, carga)
    assert firma.solicitud_canonica.split("\n")[1] == "/test%24file.text"
    assert firma.encabezados_firmados == "date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class"
    assert firma.autorizacion.endswith("Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd")


def test_ejemplos_s3_con_subrecurso_y_consulta_ordenada():
    ciclo = _firma_s3("GET", "/", [("lifecycle", "")], {}, VACIO)
    assert ciclo.solicitud_canonica.split("\n")[2] == "lifecycle="
    assert ciclo.autorizacion.endswith("Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543")
    listado = _firma_s3("GET", "/", [("prefix", "J"), ("max-keys", "2")], {}, VACIO)
    assert listado.solicitud_canonica.split("\n")[2] == "max-keys=2&prefix=J"
    assert listado.autorizacion.endswith("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7")


def test_derivacion_de_la_clave_de_firma_del_ejemplo_de_aws():
    clave = sigv4.clave_de_firma("wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", "20120215", "us-east-1", "iam")
    assert clave.hex() == "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d"


def test_carga_sin_firmar_frente_al_hash_del_cuerpo():
    assert sigv4.hash_carga(b"x", sin_firmar=True) == "UNSIGNED-PAYLOAD"
    assert sigv4.hash_carga(None) == VACIO == sigv4.HASH_VACIO
    ahora = datetime(2026, 10, 1, 12, 0, tzinfo=UTC)
    firmado = sigv4.encabezados_s3("PUT", "c.r2.cloudflarestorage.com", "/b/k.json", b"{}", S3,
                                   region="auto", ahora=ahora)
    sin_firmar = sigv4.encabezados_s3("PUT", "c.r2.cloudflarestorage.com", "/b/k.json", b"{}", S3,
                                      region="auto", ahora=ahora, carga_sin_firmar=True)
    assert firmado["x-amz-content-sha256"] == sigv4.hash_carga(b"{}")
    assert sin_firmar["x-amz-content-sha256"] == "UNSIGNED-PAYLOAD"
    assert firmado["authorization"] != sin_firmar["authorization"]
    texto, _ = sigv4.solicitud_canonica("PUT", "/b/k.json", [], {"host": "h", "x-amz-date": "x"}, "UNSIGNED-PAYLOAD")
    assert texto.endswith("\nUNSIGNED-PAYLOAD")
    with pytest.raises(ValueError):
        sigv4.solicitud_canonica("PUT", "/", [], {"host": "h"}, "no-es-un-hash")


def test_encabezados_s3_para_r2_firman_region_auto_y_todos_los_encabezados():
    ahora = datetime(2026, 10, 1, 7, 5, 9, tzinfo=UTC)
    encabezados = sigv4.encabezados_s3(
        "PUT", "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com", "/qtpillo-dataset/casos/v1/a b.json",
        b"{}", S3, region="auto", ahora=ahora,
        extra={"Content-Type": "application/json", "x-amz-meta-sha256": "ab"})
    assert encabezados["x-amz-date"] == "20261001T070509Z"
    autorizacion = encabezados["authorization"]
    assert "Credential=AKIAIOSFODNN7EXAMPLE/20261001/auto/s3/aws4_request" in autorizacion
    assert "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-meta-sha256" in autorizacion
    with pytest.raises(ValueError):
        sigv4.encabezados_s3("GET", "h", "/b/k", None, S3, region="auto", ahora=ahora, extra={"Authorization": "x"})


def test_uri_canonica_codifica_una_vez_cada_segmento_y_conserva_la_barra():
    assert sigv4.ruta_canonica("/b/casos/v1/a b+c~ñ.json") == "/b/casos/v1/a%20b%2Bc~%C3%B1.json"
    assert sigv4.ruta_canonica("/b/ya%20codificada") == "/b/ya%2520codificada"
    assert sigv4.ruta_canonica("") == "/"
    assert sigv4.codificar_uri("a/b") == "a%2Fb"


def test_encabezados_canonicos_ordenados_unidos_y_sin_saltos():
    bloque, firmados = sigv4.encabezados_canonicos([("X-B", "2"), ("x-a", " 1 "), ("X-B", "3")])
    assert bloque == "x-a:1\nx-b:2,3\n" and firmados == "x-a;x-b"
    with pytest.raises(ValueError):
        sigv4.encabezados_canonicos({"x-a": "uno\r\ndos"})


def test_firma_exige_host_y_momento_valido_y_repr_sin_secreto():
    with pytest.raises(ValueError):
        sigv4.firmar("GET", "/", [], {"x-amz-date": MOMENTO_S3}, VACIO, S3, region="auto", servicio="s3",
                     momento=MOMENTO_S3)
    with pytest.raises(ValueError):
        sigv4.firmar("GET", "/", [], {"host": "h"}, VACIO, S3, region="auto", servicio="s3", momento="2026-10-01")
    with pytest.raises(ValueError):
        sigv4.momento_amz(datetime(2026, 10, 1))
    assert "wJalr" not in repr(S3) and "AKIA" not in repr(S3)
