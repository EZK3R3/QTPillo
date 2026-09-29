"""Pruebas de las plantillas de correo de Auth (supabase/templates) y de su declaración en supabase/config.toml.

Fijan el contrato del diseño: un archivo por tipo con el asunto acordado, HTML en español sin recursos externos
ni seguimiento, enlace a una página propia con el token en el fragmento y el tipo correcto, el mismo enlace
también como texto, código de 6 dígitos solo donde corresponde (nunca en el asunto), solo variables que GoTrue
entrega a cada tipo, colores de la marca con contraste AA y la misma lectura que hace configurar_auth.py.
"""
from __future__ import annotations

import re
import sys
import tomllib
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import configurar_auth as ca  # noqa: E402

RAIZ = Path(__file__).resolve().parents[3]
SUPABASE = RAIZ / "supabase"
CARPETA = SUPABASE / "templates"

# tipo → (archivo, asunto, página del enlace, type del enlace, lleva código de 6 dígitos)
PLANTILLAS = {
    "confirmation": ("confirmacion.html", "Confirma tu correo en QTPillo", "confirmar-correo", "email", True),
    "recovery": ("recuperacion.html", "Crea una contraseña nueva en QTPillo", "restablecer-contrasena", "recovery", True),
    "email_change": ("cambio_correo.html", "Confirma tu correo en QTPillo", "confirmar-correo", "email_change", True),
    "magic_link": ("enlace_magico.html", "Tu acceso a QTPillo", "confirmar-correo", "email", True),
    "invite": ("invitacion.html", "Te invitaron a QTPillo", "confirmar-correo", "invite", False),
    "reauthentication": ("reautenticacion.html", "Tu código de verificación de QTPillo", None, None, True),
}
# tipo → (archivo, asunto, página de {{ .SiteURL }})
AVISOS = {
    "password_changed": ("aviso_contrasena.html", "Se creó o se cambió la contraseña de tu cuenta de QTPillo",
                         "recuperar-contrasena"),
    "email_changed": ("aviso_correo.html", "Se cambió el correo de tu cuenta de QTPillo", "contacto"),
}
# Datos que GoTrue pasa a cada tipo (internal/mailer/templatemailer); ConfirmationURL queda fuera a propósito:
# un escáner de enlaces lo consumiría al abrir el correo.
_CON_ENLACE = {"SiteURL", "Email", "Token", "TokenHash", "RedirectTo", "Data"}
VARIABLES = {
    "confirmation": _CON_ENLACE,
    "recovery": _CON_ENLACE,
    "magic_link": _CON_ENLACE,
    "invite": _CON_ENLACE,
    "email_change": _CON_ENLACE | {"NewEmail", "SendingTo"},
    "reauthentication": {"SiteURL", "Email", "Token"},
    "password_changed": {"SiteURL", "Email", "Data"},
    "email_changed": {"SiteURL", "Email", "OldEmail", "Data"},
}
PAGINAS = {"confirmar-correo", "restablecer-contrasena", "recuperar-contrasena", "contacto"}
COLORES_MARCA = {"#211C33", "#6B6B6B", "#FFFFFF", "#2E13F5"}
PROHIBIDOS = ("<img", "<script", "<link", "<iframe", "<form", "<style", "<object", "<embed", "src=", "url(",
              "@import", "http://", "https://", "{{ .ConfirmationURL }}", "ConfirmationURL")
AVISO_CODIGO = "Nadie de QTPillo te pedirá este código."


def _configuracion() -> dict:
    return tomllib.loads((SUPABASE / "config.toml").read_text(encoding="utf-8"))


def _todas() -> dict[str, str]:
    archivos = {tipo: datos[0] for tipo, datos in PLANTILLAS.items()}
    archivos.update({tipo: datos[0] for tipo, datos in AVISOS.items()})
    return archivos


def _texto(archivo: str) -> str:
    return (CARPETA / archivo).read_bytes().decode("utf-8")


def _enlace(pagina: str, tipo_enlace: str) -> str:
    return f"{{{{ .RedirectTo }}}}/{pagina}#token_hash={{{{ .TokenHash }}}}&type={tipo_enlace}"


def test_config_toml_carga_y_fija_la_politica_de_correo_y_contrasena():
    configuracion = _configuracion()
    auth = configuracion["auth"]
    assert auth["minimum_password_length"] == 8 and auth["password_requirements"] == ""
    assert auth["rate_limit"]["email_sent"] == 30
    correo = auth["email"]
    assert correo["enable_confirmations"] is True and correo["double_confirm_changes"] is True
    assert correo["max_frequency"] == "60s" and correo["otp_length"] == 6 and correo["otp_expiry"] == 3600
    assert correo["secure_password_change"] is False
    # Sin autoconfirmación de SMS (GoTrue la combina con la del correo): /signup no responde 422 ante un correo
    # ya confirmado. El alta por teléfono sigue deshabilitada.
    telefono = auth["sms"]
    assert telefono["enable_confirmations"] is True and telefono["enable_signup"] is False


def test_cada_tipo_declara_el_asunto_del_diseno_y_un_archivo_que_existe():
    correo = _configuracion()["auth"]["email"]
    assert set(correo["template"]) == set(PLANTILLAS)
    assert set(correo["notification"]) == set(AVISOS)
    for tipo, (archivo, asunto, *_ ) in PLANTILLAS.items():
        seccion = correo["template"][tipo]
        assert seccion["subject"] == asunto
        # La CLI resuelve el content_path de una plantilla contra la raíz del repositorio.
        assert seccion["content_path"] == f"./supabase/templates/{archivo}"
        assert (RAIZ / seccion["content_path"]).is_file()
    for tipo, (archivo, asunto, _) in AVISOS.items():
        seccion = correo["notification"][tipo]
        assert seccion["enabled"] is True and seccion["subject"] == asunto
        # …y el de un aviso contra supabase/.
        assert seccion["content_path"] == f"./templates/{archivo}"
        assert (SUPABASE / seccion["content_path"]).is_file()


def test_no_hay_plantillas_sin_declarar():
    assert {ruta.name for ruta in CARPETA.glob("*.html")} == set(_todas().values())


def test_asuntos_sin_variables_ni_codigo():
    correo = _configuracion()["auth"]["email"]
    for seccion in (*correo["template"].values(), *correo["notification"].values()):
        assert "{{" not in seccion["subject"] and "Token" not in seccion["subject"]
        assert not re.search(r"\d{6}", seccion["subject"])


@pytest.mark.parametrize("tipo", sorted(_todas()))
def test_html_en_espanol_utf8_sin_recursos_externos_ni_seguimiento(tipo):
    crudo = (CARPETA / _todas()[tipo]).read_bytes()
    assert not crudo.startswith(b"\xef\xbb\xbf"), "sin BOM"
    texto = crudo.decode("utf-8")
    assert "\r" not in texto
    assert texto.startswith("<!doctype html>\n<html lang=\"es\">")
    assert '<meta charset="utf-8">' in texto
    for prohibido in PROHIBIDOS:
        assert prohibido not in texto, prohibido
    asunto = PLANTILLAS[tipo][1] if tipo in PLANTILLAS else AVISOS[tipo][1]
    assert f"<title>{asunto}</title>" in texto
    assert "No respondas a este correo." in texto


@pytest.mark.parametrize("tipo", sorted(_todas()))
def test_solo_variables_que_gotrue_entrega_a_cada_tipo(tipo):
    texto = _texto(_todas()[tipo])
    acciones = re.findall(r"\{\{.*?\}\}", texto)
    assert acciones, "cada correo usa al menos una variable"
    for accion in acciones:
        coincidencia = re.fullmatch(r"\{\{ \.([A-Za-z]+) \}\}", accion)
        assert coincidencia, f"acción de plantilla no admitida: {accion}"
        assert coincidencia.group(1) in VARIABLES[tipo], accion
    assert texto.count("{{") == texto.count("}}") == len(acciones)


@pytest.mark.parametrize("tipo", sorted(PLANTILLAS))
def test_enlace_a_pagina_propia_con_token_en_el_fragmento_y_tipo_correcto(tipo):
    archivo, _, pagina, tipo_enlace, _ = PLANTILLAS[tipo]
    texto = _texto(archivo)
    if pagina is None:
        assert "href=" not in texto and "{{ .TokenHash }}" not in texto and "{{ .RedirectTo }}" not in texto
        return
    enlace = _enlace(pagina, tipo_enlace)
    assert texto.count(f'href="{enlace}"') == 2  # botón y enlace de respaldo
    assert texto.count(f">{enlace}</a>") == 1  # el mismo enlace, visible como texto
    assert set(re.findall(r"[#&]type=([a-z_]+)", texto)) == {tipo_enlace}
    assert "?token_hash" not in texto  # nunca en la consulta: quedaría en los registros del servidor


@pytest.mark.parametrize("tipo", sorted(AVISOS))
def test_avisos_enlazan_al_sitio_sin_token(tipo):
    archivo, _, pagina = AVISOS[tipo]
    texto = _texto(archivo)
    enlace = f"{{{{ .SiteURL }}}}/{pagina}"
    assert texto.count(f'href="{enlace}"') == 2 and texto.count(f">{enlace}</a>") == 1
    assert "{{ .Token }}" not in texto and "{{ .TokenHash }}" not in texto and "{{ .RedirectTo }}" not in texto


def test_aviso_de_contrasena_vale_para_la_primera_y_para_cada_cambio():
    """GoTrue envía el aviso en toda escritura de contraseña de una cuenta con correo, también la primera (cuenta que
    venía de una sesión anónima) y la que reemplaza la de un alta previa sin confirmar: el texto no afirma un cambio."""
    texto = _texto("aviso_contrasena.html")
    assert "Se creó o se cambió la contraseña de tu cuenta de QTPillo ({{ .Email }})" in texto
    assert "también la primera" in texto
    assert "Si fuiste tú, no tienes que hacer nada." in texto
    assert "Si no fuiste tú, crea una contraseña nueva ahora con «¿Olvidaste tu contraseña?»" in texto
    assert texto.count('href="{{ .SiteURL }}/recuperar-contrasena"') == 2
    assert "se cambió." not in texto  # nunca afirma solo un cambio


@pytest.mark.parametrize("tipo", sorted(_todas()))
def test_todos_los_enlaces_llevan_a_paginas_de_la_web(tipo):
    texto = _texto(_todas()[tipo])
    for destino in re.findall(r'href="([^"]*)"', texto):
        coincidencia = re.fullmatch(
            r"\{\{ \.(RedirectTo|SiteURL) \}\}/([a-z-]+)(#token_hash=\{\{ \.TokenHash \}\}&type=[a-z_]+)?", destino)
        assert coincidencia, destino
        base, pagina, fragmento = coincidencia.groups()
        assert pagina in PAGINAS
        # Con token: el origen que pidió el correo; sin token (avisos): el sitio.
        assert (base == "RedirectTo") == (fragmento is not None)


@pytest.mark.parametrize("tipo", sorted(PLANTILLAS))
def test_codigo_solo_donde_corresponde_con_vigencia_y_advertencia(tipo):
    archivo, _, _, _, lleva_codigo = PLANTILLAS[tipo]
    texto = _texto(archivo)
    assert ("{{ .Token }}" in texto) is lleva_codigo
    assert "1 hora" in texto and "una sola vez" in texto
    assert (AVISO_CODIGO in texto) is lleva_codigo
    if lleva_codigo:
        assert re.search(r"font-family:'Courier New',Courier,monospace;[^\"]*\">\{\{ \.Token \}\}</p>", texto)


def _luminancia(color: str) -> float:
    canales = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lineales = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in canales]
    return 0.2126 * lineales[0] + 0.7152 * lineales[1] + 0.0722 * lineales[2]


def _contraste(a: str, b: str) -> float:
    claro, oscuro = sorted((_luminancia(a), _luminancia(b)), reverse=True)
    return (claro + 0.05) / (oscuro + 0.05)


@pytest.mark.parametrize("tipo", sorted(_todas()))
def test_colores_de_la_marca_con_contraste_aa(tipo):
    texto = _texto(_todas()[tipo])
    assert {color.upper() for color in re.findall(r"#[0-9A-Fa-f]{6}\b", texto)} <= COLORES_MARCA
    assert "#211C33" in texto
    assert ("#2E13F5" in texto) is ("href=" in texto)  # el color de enlace, solo donde hay enlaces
    for primer_plano in ("#211C33", "#6B6B6B", "#2E13F5"):
        assert _contraste(primer_plano, "#FFFFFF") >= 4.5, primer_plano
    assert _contraste("#FFFFFF", "#211C33") >= 4.5  # texto del botón


def test_la_herramienta_lee_los_mismos_archivos_y_asuntos():
    local = ca.leer_configuracion_local(RAIZ)
    for plantilla in local.plantillas:
        archivo, asunto, *_ = PLANTILLAS[plantilla.tipo]
        assert plantilla.ruta == (CARPETA / archivo).resolve() and plantilla.asunto == asunto
        assert plantilla.contenido == _texto(archivo)
    for aviso in local.avisos:
        archivo, asunto, _ = AVISOS[aviso.tipo]
        assert aviso.ruta == (CARPETA / archivo).resolve() and aviso.asunto == asunto
        assert aviso.contenido == _texto(archivo)
    assert set(ca.huellas_locales(local)) == set(_todas())
