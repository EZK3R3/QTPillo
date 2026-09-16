"""E3 — `url_evidencia`: el acceso se registra ANTES de firmar; denegado o inexistente no firman; sin rutas en la salida."""

from __future__ import annotations

import dobles_dominio as d
import pytest
from qtpillo_contratos import UrlEvidenciaV1
from qtpillo_dominio.casos_uso.evidencias import MOTIVOS_ACCESO, url_evidencia
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import AccesoEvidencia

DERIVADA = AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage="uid/rep/redactada.webp", ttl_segundos=300)
ORIGINAL = AccesoEvidencia(bucket="evidencias-originales", ruta_storage="uid/rep/orig.jpg", ttl_segundos=60)


@pytest.fixture
def orden() -> list[str]:
    return []


@pytest.fixture
def firmador(orden) -> d.FirmadorUrlsFalso:
    return d.FirmadorUrlsFalso(orden=orden)


@pytest.fixture
def pedir(usuario, repo, firmador, reloj, auditor, orden):
    repo.orden = orden
    repo.acceso = DERIVADA

    def _pedir(motivo: str | None = None):
        return url_evidencia(usuario, d.EVIDENCIA_ID, motivo, repo=repo, firmador_urls=firmador, reloj=reloj, auditor=auditor)

    return _pedir


def test_registra_el_acceso_antes_de_firmar_y_devuelve_url_evidencia(pedir, repo, firmador, orden, usuario, auditor) -> None:
    resultado = pedir()

    assert orden == ["acceso", "firma"]
    assert repo.llamadas == [("registrar_acceso_evidencia", usuario, d.EVIDENCIA_ID, None)]
    assert firmador.llamadas == [("evidencias-derivadas", "uid/rep/redactada.webp", 300)]
    assert isinstance(resultado, UrlEvidenciaV1)
    assert resultado.evidencia_id == str(d.EVIDENCIA_ID)
    assert resultado.original is False
    assert resultado.url == firmador.url
    assert resultado.ttl_segundos == 300
    assert resultado.expira_en == "2026-09-15T12:05:00+00:00"
    assert "uid/rep/redactada.webp" not in resultado.model_dump_json()
    assert auditor.acciones() == ["api.url_evidencia_firmada"]
    assert auditor.registros[0].detalle == {"original": False, "ttl_segundos": 300}
    assert auditor.registros[0].actor_id == d.UID


def test_acceso_denegado_no_firma_ni_audita(pedir, repo, firmador, auditor) -> None:
    repo.acceso = ErrorDominio("acceso_denegado", "prohibido")
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("acceso_denegado", "prohibido")
    assert firmador.llamadas == []
    assert auditor.registros == []


def test_evidencia_inexistente_no_firma(pedir, repo, firmador) -> None:
    repo.acceso = ErrorDominio("evidencia_no_encontrada", "no_encontrado")
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert excinfo.value.code == "evidencia_no_encontrada"
    assert firmador.llamadas == []


@pytest.mark.parametrize("motivo", ["peritaje", "consulta; drop table", "", "PERITAJE_JUDICIAL"])
def test_motivo_fuera_del_catalogo_no_toca_la_base(pedir, repo, firmador, motivo: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        pedir(motivo)
    assert (excinfo.value.code, excinfo.value.tipo) == ("motivo_invalido", "invalido")
    assert repo.llamadas == []
    assert firmador.llamadas == []


@pytest.mark.parametrize("motivo", sorted(MOTIVOS_ACCESO))
def test_motivo_del_catalogo_se_reenvia_a_la_base(pedir, repo, motivo: str) -> None:
    pedir(motivo)
    assert repo.llamadas[0][3] == motivo


def test_original_con_ttl_corto(pedir, repo, auditor) -> None:
    repo.acceso = ORIGINAL
    resultado = pedir("auditoria_custodia")
    assert resultado.original is True
    assert resultado.ttl_segundos == 60
    assert resultado.expira_en == "2026-09-15T12:01:00+00:00"
    assert auditor.registros[0].detalle == {"original": True, "ttl_segundos": 60}


@pytest.mark.parametrize(
    "acceso",
    [
        AccesoEvidencia(bucket="otro-bucket", ruta_storage="x", ttl_segundos=60),
        AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage="x", ttl_segundos=120),
        AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage="", ttl_segundos=60),
    ],
    ids=["bucket_fuera_de_lista", "ttl_fuera_de_enum", "ruta_vacia"],
)
def test_respuesta_de_la_base_fuera_de_contrato_no_firma(pedir, repo, firmador, acceso: AccesoEvidencia) -> None:
    repo.acceso = acceso
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")
    assert firmador.llamadas == []


def test_fallo_del_firmador_es_storage_no_disponible(pedir, firmador) -> None:
    firmador.fallo = RuntimeError("storage caido")
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("storage_no_disponible", "dependencia")


def test_error_dominio_del_firmador_se_propaga(pedir, firmador) -> None:
    firmador.fallo = ErrorDominio("storage_no_disponible", "dependencia", {"http_status": 503})
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert excinfo.value.detalle == {"http_status": 503}


def test_url_firmada_fuera_de_contrato_es_respuesta_invalida(pedir, firmador) -> None:
    firmador.url = "no es una uri"
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert excinfo.value.code == "respuesta_invalida"


def test_url_firmada_mas_larga_que_el_contrato_es_respuesta_invalida(pedir, firmador) -> None:
    firmador.url = "https://proyecto.supabase.co/" + "a" * 2048
    with pytest.raises(ErrorDominio) as excinfo:
        pedir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")


def test_fallo_de_auditoria_no_rompe_la_respuesta(pedir, auditor) -> None:
    auditor.fallo = RuntimeError("auditoria caida")
    assert pedir().ttl_segundos == 300
