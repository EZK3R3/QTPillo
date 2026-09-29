"""AS-R05 — enlaces del asistente: solo rutas internas permitidas, limpieza del texto y filtro incremental del stream."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from qtpillo_dominio.asistente.conocimiento import cargar_conocimiento
from qtpillo_dominio.asistente.enlaces import (
    EnlaceInterno,
    FiltroTexto,
    enlaces_de,
    enlaces_de_rutas,
    resolver,
    rutas_permitidas,
    sanear,
)

CONOCIMIENTO = cargar_conocimiento(Path(__file__).parent / "fixtures" / "conocimiento_minimo.json")
PUBLICO = rutas_permitidas(CONOCIMIENTO, "publico", "portal")
PERSONAL = rutas_permitidas(CONOCIMIENTO, "personal", "todo")


def test_ac_05_1_enlace_externo_y_del_personal_quedan_como_texto_plano_para_el_publico() -> None:
    texto = "Mira [x](https://evil.test) y [y](/backoffice) o [reportar](/reportar)."
    assert sanear(texto, PUBLICO) == "Mira x y y o [reportar](/reportar)."
    assert enlaces_de(texto, PUBLICO) == [EnlaceInterno("/reportar", "Reportar una infracción")]
    assert [e.ruta for e in enlaces_de(texto, PERSONAL)] == ["/backoffice", "/reportar"]


@pytest.mark.parametrize(
    "ruta",
    ["//evil.test", r"/\evil.test", "javascript:alert(1)", "data:text/html,x", "mailto:a@b.co", "/reportar?x=1", "/reportar#a",
     "/Reportar", "/verificar/QTP-26-1", "/backoffice/metricas"],
)
def test_rutas_no_permitidas_para_el_publico(ruta: str) -> None:
    assert resolver(ruta, PUBLICO) is None
    assert sanear(f"[texto]({ruta})", PUBLICO) == "texto"


def test_verificacion_de_un_expediente_siempre_se_permite_y_barra_final_se_tolera() -> None:
    assert resolver("/verificar/QTP-2026-000123", PUBLICO) == EnlaceInterno(
        "/verificar/QTP-2026-000123", "Verificar el expediente QTP-2026-000123"
    )
    assert resolver("/como-funciona/", PUBLICO) == EnlaceInterno("/como-funciona", "Cómo funciona")
    assert resolver("/", PUBLICO) == EnlaceInterno("/", "Inicio")


def test_un_enlace_que_el_patron_no_reconoce_se_rompe_salvo_si_es_permitido() -> None:
    assert sanear("[a [b] c](/backoffice) y [ok [x]](/reportar)", PUBLICO) == "[a [b] c] (/backoffice) y [ok [x]](/reportar)"
    assert "](" not in sanear("[" + "x" * 250 + "](https://evil.test)", PUBLICO)


def test_urls_sueltas_autoenlaces_emojis_y_admiracion_se_retiran() -> None:
    texto = "¡Hola! 😀 Visita https://evil.test/x o www.evil.test y <https://evil.test>.   Listo!! 👍🏽"
    assert sanear(texto, PUBLICO) == "Hola. Visita o y. Listo. "
    assert sanear("  - sangría\n**negrita**  \n1. paso", PUBLICO) == "  - sangría\n**negrita**  \n1. paso"


def test_maximo_cuatro_enlaces_sin_repetir_y_desde_rutas_de_una_ficha() -> None:
    texto = " ".join(f"[{r}]({r})" for r in ["/reportar", "/reportar", "/mis-reportes", "/verificar", "/como-funciona", "/contacto"])
    assert [e.ruta for e in enlaces_de(texto, PUBLICO)] == ["/reportar", "/mis-reportes", "/verificar", "/como-funciona"]
    assert [e.ruta for e in enlaces_de_rutas(["/backoffice", "/reportar", "/reportar"], PUBLICO)] == ["/reportar"]


TEXTO_STREAM = (
    "Para reportar abre [Reportar](/reportar). No uses [este](https://evil.test/ruta) ni <https://x.test> "
    "ni https://evil.test/largo. Tu placa [PLACA_1] no sale del teléfono. ¡Listo! 🚗 Revisa [estado](/mis-reportes)."
)


@pytest.mark.parametrize("tamano", [1, 2, 3, 5, 7, 11, 17, 40])
def test_el_filtro_incremental_equivale_a_sanear_el_texto_completo(tamano: int) -> None:
    filtro = FiltroTexto(PUBLICO)
    partes = [filtro.alimentar(TEXTO_STREAM[i : i + tamano]) for i in range(0, len(TEXTO_STREAM), tamano)]
    salida = "".join(partes) + filtro.cerrar()
    # Un retiro en el borde de dos fragmentos puede dejar dos espacios seguidos; el texto es el mismo.
    assert re.sub(r"\s+", " ", salida) == re.sub(r"\s+", " ", sanear(TEXTO_STREAM, PUBLICO))
    assert "evil" not in salida and "https" not in salida and "🚗" not in salida and "!" not in salida
    assert "[Reportar](/reportar)" in salida and "Tu placa no sale" in salida and "PLACA" not in salida


def test_el_filtro_no_retiene_texto_normal_mas_de_lo_necesario() -> None:
    filtro = FiltroTexto(PUBLICO)
    assert filtro.alimentar("Hola, ") == "Hola,"
    assert filtro.alimentar("ve a [Rep") == " ve a"
    assert filtro.alimentar("ortar](/reportar) y ") == " [Reportar](/reportar) y"
    assert filtro.alimentar("mira htt") == " mira"
    assert filtro.alimentar("p://x.test fin") == " fin"
    assert filtro.cerrar() == ""


# ------------------------------------------------------------------------ marcado de herramientas como texto (LLM05)

# Contenido real de `innti-dev` en la evaluación en vivo (pico-01, 2026-09-28): la llamada llegó como texto.
MARCADO_REAL = (
    'Voy a consultarlo.]<]minimax[>[<tool_call>\n]<]minimax[>[<invoke name="consultar_pico_y_placa">]<]minimax[>['
    '<invoke name="ciudad">Medellín]<]minimax[>[</invoke>]<]minimax[>[<invoke name="placa>[PLACA_1]]<]minimax[>['
    '</invoke>]<]minimax[>[</invoke>\n]<]minimax[>[</tool_call>'
)
MARCADO_ESTANDAR = (
    'Consulto. <minimax:tool_call>\n<invoke name="consultar_infracciones">\n<parameter name="codigo">C.24</parameter>\n'
    "</invoke>\n</minimax:tool_call>\nListo."
)


@pytest.mark.parametrize("texto,esperado", [
    (MARCADO_REAL, "Voy a consultarlo."),
    (MARCADO_ESTANDAR, "Consulto. \nListo."),
    ('Antes <invoke name="verificar_expediente"><parameter name="numero">QTP-2026-000001</parameter></invoke> sin cierre', "Antes "),
    ("Texto ]<]minimax[>[ suelto </invoke> y </tool_call> fin", "Texto suelto y fin"),
])
def test_el_marcado_de_herramientas_nunca_llega_a_la_persona(texto: str, esperado: str) -> None:
    assert sanear(texto, PUBLICO) == esperado


@pytest.mark.parametrize("tamano", [1, 2, 3, 4, 5, 7, 11, 13, 17, 29, 64])
def test_el_marcado_real_partido_en_trozos_arbitrarios_se_retira(tamano: int) -> None:
    filtro = FiltroTexto(PUBLICO)
    partes = [filtro.alimentar(MARCADO_REAL[i : i + tamano]) for i in range(0, len(MARCADO_REAL), tamano)]
    salida = "".join(partes) + filtro.cerrar()
    assert salida == "Voy a consultarlo." and filtro.marcado_retirado
    for resto in ("minimax", "invoke", "tool_call", "PLACA", "Medellín", "<", ">"):
        assert resto not in salida


@pytest.mark.parametrize("texto,esperado", [
    ("Tu placa [PLACA_1] no tiene pico y placa hoy.", "Tu placa no tiene pico y placa hoy."),
    ("[PLACA_1] no tiene pico y placa.", "Tu placa no tiene pico y placa."),
    ("Hoy. [PLACA_2] puede circular.", "Hoy. Tu placa puede circular."),
    ("El dígito de [PLACA_1] es 3 y la de al lado, [PLACA], no se ve.", "El dígito de tu placa es 3 y la de al lado, tu placa, no se ve."),
])
def test_las_marcas_de_placa_se_dicen_tu_placa(texto: str, esperado: str) -> None:
    assert sanear(texto, PUBLICO) == esperado
    for tamano in (1, 3, 7):
        filtro = FiltroTexto(PUBLICO)
        salida = "".join(filtro.alimentar(texto[i : i + tamano]) for i in range(0, len(texto), tamano)) + filtro.cerrar()
        assert salida == esperado, tamano


@pytest.mark.parametrize("tamano", [1, 2, 5, 9, 100])
def test_sin_espacio_antes_de_la_puntuacion_ni_dobles_sin_romper_markdown(tamano: int) -> None:
    texto = "Hola 😀. Usa QTPillo 🚗 , es fácil  (mira https://x.test ).\n  - sangría  y lista\n**negrita**  \n1. paso"
    esperado = "Hola. Usa QTPillo, es fácil (mira).\n  - sangría y lista\n**negrita**  \n1. paso"
    assert sanear(texto, PUBLICO) == esperado
    filtro = FiltroTexto(PUBLICO)
    salida = "".join(filtro.alimentar(texto[i : i + tamano]) for i in range(0, len(texto), tamano)) + filtro.cerrar()
    assert salida == esperado


def test_un_enlace_con_la_ruta_como_texto_usa_la_etiqueta_del_mapa() -> None:
    assert sanear("Abre [/verificar](/verificar) o [ /mis-reportes ](/mis-reportes/).", PUBLICO) == (
        "Abre [Verificar un expediente](/verificar) o [Mis reportes](/mis-reportes)."
    )



# ------------------------------------------------------------------------ auditoría F4: A-03, A-10, A-11

# Marcado entre corchetes observado en vivo (corrida de las 22:00 UTC, pico-01).
MARCADO_CORCHETES = (
    'Te lo consulto.\n[tool_call]\nconsultar_pico_y_placa\n{"ciudad": "Medellín", "placa": "[PLACA_1]"}\n[/tool_call]\nListo.'
)


@pytest.mark.parametrize("tamano", [1, 2, 3, 5, 8, 13, 21, 1000])
def test_a03_el_marcado_entre_corchetes_se_descarta_en_trozos(tamano: int) -> None:
    esperado = "Te lo consulto.\n\nListo."
    assert sanear(MARCADO_CORCHETES, PUBLICO) == esperado
    filtro = FiltroTexto(PUBLICO)
    salida = "".join(filtro.alimentar(MARCADO_CORCHETES[i : i + tamano]) for i in range(0, len(MARCADO_CORCHETES), tamano))
    salida += filtro.cerrar()
    assert salida == esperado and filtro.marcado_retirado
    sin_cierre = FiltroTexto(PUBLICO)
    corte = "Consulto. [tool_call] consultar_infracciones {}"
    assert "".join(sin_cierre.alimentar(corte[i : i + tamano]) for i in range(0, len(corte), tamano)) + sin_cierre.cerrar() == "Consulto. "


@pytest.mark.parametrize("texto", [
    "Mira [esto](javascript:alert(1)) y sigue.",
    "Ve a [b]( /reportar ) ahora.",
    "Abre [Reportar](/reportar) o [x](https://evil.test/a(b)c) fin.",
    "[Pico y placa]( /infracciones/pico-y-placa )",
])
@pytest.mark.parametrize("tamano", [1, 2, 3, 4, 6, 10])
def test_a10_el_filtro_en_trozos_equivale_a_sanear_con_parentesis_y_espacios(texto: str, tamano: int) -> None:
    filtro = FiltroTexto(PUBLICO)
    salida = "".join(filtro.alimentar(texto[i : i + tamano]) for i in range(0, len(texto), tamano)) + filtro.cerrar()
    assert salida == sanear(texto, PUBLICO)
    assert "javascript" not in salida and "evil" not in salida


@pytest.mark.parametrize("texto,esperado", [
    ("Revisé tu [PLACA_1] y no tiene pico y placa.", "Revisé tu placa y no tiene pico y placa."),
    ("Con su [PLACA] basta; mi [PLACA_2] también.", "Con su placa basta; mi placa también."),
    ("Esta [PLACA_1] aplica.", "Esta placa aplica."),
])
@pytest.mark.parametrize("tamano", [1, 2, 4, 100])
def test_a11_un_determinante_ante_la_marca_no_se_duplica(texto: str, esperado: str, tamano: int) -> None:
    assert sanear(texto, PUBLICO) == esperado
    filtro = FiltroTexto(PUBLICO)
    assert "".join(filtro.alimentar(texto[i : i + tamano]) for i in range(0, len(texto), tamano)) + filtro.cerrar() == esperado



# ------------------------------------------------------------------------ enlaces de respaldo


def ficha(id_ficha: str, enlaces: tuple[str, ...]):  # noqa: ANN201
    from qtpillo_dominio.asistente.conocimiento import Ficha

    return Ficha(id=id_ficha, titulo="Título", audiencia="publico", palabras_clave=("a", "b", "c"), contenido="Texto.",
                 enlaces=enlaces, preguntas=("¿Pregunta?",), fuentes=("docs/arquitectura/asistente.md",))


def test_respaldo_como_en_produccion_sin_la_politica_ni_ruido() -> None:
    from qtpillo_dominio.asistente.enlaces import enlaces_de_respaldo

    permitidas = {**PUBLICO, "/infracciones": "Infracciones y valores"}
    fichas = [ficha("infracciones.pico-y-placa", ("/infracciones/pico-y-placa",)),
              ficha("asistente.sobre", ("/privacidad/politica", "/como-funciona")),
              ficha("infracciones.valores", ("/infracciones",))]
    assert [e.ruta for e in enlaces_de_respaldo(fichas, permitidas)] == ["/infracciones/pico-y-placa"]
    fichas[1] = ficha("guia.pasos", ("/como-funciona", "/reportar"))
    assert [e.ruta for e in enlaces_de_respaldo(fichas, permitidas)] == ["/infracciones/pico-y-placa", "/como-funciona"]
    tres = [ficha("guia.pasos", ("/reportar", "/como-funciona", "/mis-reportes")), ficha("otra.x", ("/contacto",))]
    assert [e.ruta for e in enlaces_de_respaldo(tres, permitidas)] == ["/reportar", "/como-funciona"]
    privacidad = [ficha("privacidad.datos", ("/privacidad/politica",)), ficha("guia.pasos", ("/reportar",))]
    assert [e.ruta for e in enlaces_de_respaldo(privacidad, permitidas)] == ["/privacidad/politica", "/reportar"]
    assert enlaces_de_respaldo([], permitidas) == []
