"""DA-74 — `ConfiguracionVoz` desde el entorno: defectos, rangos, núcleos, modelo `.onnx` con nombre de voz y `repr`
sin rutas."""

from __future__ import annotations

from pathlib import Path

import pytest

import dobles_api as da
from qtpillo_api.configuracion import MAX_NUCLEOS_VOZ, Configuracion, ConfiguracionVoz, ErrorConfiguracion


def cargar(**variables: str) -> Configuracion:
    return Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, **variables})


def test_defectos() -> None:
    voz = cargar().voz
    assert voz == ConfiguracionVoz()
    assert voz.habilitada is True and voz.modelo == Path("/app/modelos/voz/es_ES-carlfm-x_low.onnx")
    assert voz.ruta_configuracion == Path("/app/modelos/voz/es_ES-carlfm-x_low.onnx.json")
    assert (voz.nombre, voz.hilos, voz.concurrencia, voz.en_espera, voz.en_curso_por_identidad) == (
        "es_ES-carlfm-x_low", 2, 1, 4, 2)
    assert (voz.espera_segundos, voz.max_caracteres, voz.max_normalizados, voz.max_frases) == (8, 300, 600, 6)
    assert (voz.caracteres_por_ventana, voz.ventana_segundos, voz.caracteres_por_minuto) == (15_000, 600, 6_000)
    assert voz.hilos * voz.concurrencia <= MAX_NUCLEOS_VOZ == 2


def test_valores_del_entorno() -> None:
    voz = cargar(
        QTPILLO_VOZ_HABILITADA="0",
        QTPILLO_VOZ_MODELO="services/api/modelos/voz/es_ES-carlfm-x_low.onnx",
        QTPILLO_VOZ_HILOS="1",
        QTPILLO_VOZ_CONCURRENCIA="2",
        QTPILLO_VOZ_EN_ESPERA="0",
        QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD="1",
        QTPILLO_VOZ_ESPERA_SEGUNDOS="3",
        QTPILLO_VOZ_MAX_CARACTERES="200",
        QTPILLO_VOZ_MAX_NORMALIZADOS="400",
        QTPILLO_VOZ_MAX_FRASES="3",
        QTPILLO_VOZ_CARACTERES_POR_VENTANA="5000",
        QTPILLO_VOZ_VENTANA_SEGUNDOS="300",
        QTPILLO_VOZ_CARACTERES_POR_MINUTO="2000",
    ).voz
    assert voz.habilitada is False and voz.modelo.name == "es_ES-carlfm-x_low.onnx"
    assert (voz.hilos, voz.concurrencia, voz.en_espera, voz.en_curso_por_identidad, voz.espera_segundos) == (1, 2, 0, 1, 3)
    assert (voz.max_caracteres, voz.max_normalizados, voz.max_frases) == (200, 400, 3)
    assert (voz.caracteres_por_ventana, voz.ventana_segundos, voz.caracteres_por_minuto) == (5000, 300, 2000)


@pytest.mark.parametrize(
    ("variables", "prefijo"),
    [
        ({"QTPILLO_VOZ_HABILITADA": "quizas"}, "QTPILLO_VOZ_HABILITADA:"),
        ({"QTPILLO_VOZ_MODELO": "/app/modelos/voz/es_ES-carlfm-x_low.bin"}, "QTPILLO_VOZ_MODELO:"),
        ({"QTPILLO_VOZ_MODELO": "/app/modelos/voz/voz con espacios.onnx"}, "QTPILLO_VOZ_MODELO:"),
        ({"QTPILLO_VOZ_MODELO": "/app/modelos/voz/.onnx"}, "QTPILLO_VOZ_MODELO:"),
        ({"QTPILLO_VOZ_HILOS": "0"}, "QTPILLO_VOZ_HILOS:"),
        ({"QTPILLO_VOZ_HILOS": "dos"}, "QTPILLO_VOZ_HILOS:"),
        ({"QTPILLO_VOZ_HILOS": "3"}, "QTPILLO_VOZ_HILOS:"),
        ({"QTPILLO_VOZ_CONCURRENCIA": "3"}, "QTPILLO_VOZ_CONCURRENCIA:"),
        ({"QTPILLO_VOZ_CONCURRENCIA": "2"}, "QTPILLO_VOZ_HILOS x QTPILLO_VOZ_CONCURRENCIA:"),
        ({"QTPILLO_VOZ_EN_ESPERA": "17"}, "QTPILLO_VOZ_EN_ESPERA:"),
        ({"QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD": "0"}, "QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD:"),
        ({"QTPILLO_VOZ_ESPERA_SEGUNDOS": "31"}, "QTPILLO_VOZ_ESPERA_SEGUNDOS:"),
        ({"QTPILLO_VOZ_MAX_CARACTERES": "301"}, "QTPILLO_VOZ_MAX_CARACTERES:"),
        ({"QTPILLO_VOZ_MAX_NORMALIZADOS": "601"}, "QTPILLO_VOZ_MAX_NORMALIZADOS:"),
        ({"QTPILLO_VOZ_MAX_NORMALIZADOS": "100"}, "QTPILLO_VOZ_MAX_NORMALIZADOS:"),
        ({"QTPILLO_VOZ_MAX_FRASES": "9"}, "QTPILLO_VOZ_MAX_FRASES:"),
        ({"QTPILLO_VOZ_CARACTERES_POR_VENTANA": "999"}, "QTPILLO_VOZ_CARACTERES_POR_VENTANA:"),
        ({"QTPILLO_VOZ_VENTANA_SEGUNDOS": "5"}, "QTPILLO_VOZ_VENTANA_SEGUNDOS:"),
        ({"QTPILLO_VOZ_CARACTERES_POR_MINUTO": "-1"}, "QTPILLO_VOZ_CARACTERES_POR_MINUTO:"),
    ],
)
def test_valores_invalidos_fallan_al_arrancar_sin_repetir_el_valor(variables: dict[str, str], prefijo: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        cargar(**variables)
    assert str(exc.value).startswith(prefijo)
    for valor in variables.values():
        if len(valor) > 3:
            assert valor not in str(exc.value), "el mensaje no repite el valor rechazado"


def test_dos_sintesis_de_un_hilo_caben_en_los_dos_nucleos() -> None:
    voz = cargar(QTPILLO_VOZ_HILOS="1", QTPILLO_VOZ_CONCURRENCIA="2").voz
    assert (voz.hilos, voz.concurrencia) == (1, 2)


def test_repr_publica_el_nombre_de_la_voz_y_nunca_la_ruta() -> None:
    config = cargar(QTPILLO_VOZ_MODELO="/home/persona/privado/es_ES-carlfm-x_low.onnx")
    texto = repr(config) + str(config)
    assert "voz_habilitada=True" in texto and "voz='es_ES-carlfm-x_low'" in texto
    assert "/home/persona" not in texto and "privado" not in texto


def test_la_configuracion_de_documentacion_usa_los_defectos() -> None:
    assert Configuracion.para_documentacion().voz == ConfiguracionVoz()
