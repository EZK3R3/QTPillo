"""Vía manual del aviso saliente (CA-avisos-envio-manual): recuperabilidad, origen y causa visible sin secretos."""

from __future__ import annotations

import pytest

from qtpillo_dominio.casos_uso.webhook_saliente import (
    CAUSAS_VISIBLES,
    ORIGENES_INTENTO,
    causa_visible_desde,
    clasificar_origen_intento,
    es_reintentable_manualmente,
)


def test_no_enviado_con_tres_automaticos_sigue_siendo_reintentable() -> None:
    # `no_enviado` deja de ser terminal: falló y puede recuperarse por acción humana explícita.
    assert es_reintentable_manualmente("no_enviado", 3) is True
    assert es_reintentable_manualmente("no_enviado", 0) is True


def test_pendiente_es_reintentable_manual_y_enviado_nunca() -> None:
    assert es_reintentable_manualmente("pendiente", 2) is True
    assert es_reintentable_manualmente("pendiente", 3) is True
    assert es_reintentable_manualmente("enviado", 1) is False
    assert es_reintentable_manualmente("enviado", 3) is False
    assert es_reintentable_manualmente("desconocido", 0) is False


def test_el_presupuesto_automatico_no_condiciona_la_via_manual() -> None:
    # El conteo automático se recibe pero no limita: mismo resultado para cualquier tope.
    for intentos in (0, 1, 2, 3):
        assert es_reintentable_manualmente("no_enviado", intentos) is True


def test_clasificar_origen_distingue_auto_y_manual() -> None:
    assert ORIGENES_INTENTO == ("auto", "manual")
    assert clasificar_origen_intento("auto") == "auto"
    assert clasificar_origen_intento("manual") == "manual"
    with pytest.raises(ValueError):
        clasificar_origen_intento("humano")


def test_causa_visible_normaliza_y_no_filtra_secretos() -> None:
    assert causa_visible_desde("timeout after 5000ms") == "timeout"
    assert causa_visible_desde("error_red") == "red"
    assert causa_visible_desde("destino_no_disponible") == "destino_no_disponible"
    assert causa_visible_desde("firma_no_disponible") == "firma_no_disponible"
    assert causa_visible_desde("http_503") == "http_5xx"
    assert causa_visible_desde("http_404") == "http_4xx"
    assert causa_visible_desde("contrato_invalido") == "http_4xx"
    assert causa_visible_desde(None) == "desconocido"
    assert causa_visible_desde("") == "desconocido"
    # Un error que pudiera traer una credencial o un cuerpo cae en desconocido, sin eco del secreto.
    causa = causa_visible_desde("api_key=xxx-super-secreta al publicar https://destino/?token=abc")
    assert causa == "desconocido"
    assert "xxx" not in causa and "secreta" not in causa and "abc" not in causa


def test_causa_visible_pertenece_al_catalogo_cerrado() -> None:
    for error in (None, "", "timeout", "error_red", "destino_no_disponible", "lo que sea con api key"):
        assert causa_visible_desde(error) in CAUSAS_VISIBLES
