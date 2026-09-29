"""Pruebas de infra/supabase-remoto/configurar_auth.py.

Sin red: la Management API y el DNS por HTTPS se sustituyen con ``httpx.MockTransport``. El servidor falso
guarda el estado de Auth como lo hace el remoto (la clave SMTP como HMAC-SHA256 con el ref) y rechaza las
plantillas mientras no haya SMTP propio, como el plan gratuito. El estado deseado sale del
``supabase/config.toml`` y de las plantillas reales del repositorio.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import io
import itertools
import json
import re
import shutil
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import configurar_auth as ca  # noqa: E402

RAIZ = Path(__file__).resolve().parents[3]
REF = "tbfavkyhghnxzjtbtedt"
OTRO_REF = "abcdefghijklmnopqrst"
TOKEN = "sbp_token-de-prueba-7f3a0000000000000000"
CLAVE_SMTP = "re_clave-smtp-de-prueba-9c1b"
FECHA = dt.datetime(2026, 9, 29, 12, 0, 0, tzinfo=dt.UTC)
ENTORNO = {
    "SUPABASE_PROJECT_REF": REF,
    "SUPABASE_ACCESS_TOKEN": TOKEN,
    "SMTP_HOST": "smtp.resend.com",
    "SMTP_PORT": "465",
    "SMTP_USER": "resend",
    "SMTP_PASS": CLAVE_SMTP,
    "SMTP_REMITENTE": "no-reply@qtpillo.com",
    "SMTP_NOMBRE": "QTPillo",
}
URLS_REMOTAS = ("http://localhost:4200,http://localhost:4200/**,https://app.qtpillo.com,https://app.qtpillo.com/**,"
                "https://backoffice.qtpillo.com,https://backoffice.qtpillo.com/**")
CLAVES_PATCH_1 = {"smtp_host", "smtp_port", "smtp_user", "smtp_pass", "smtp_admin_email", "smtp_sender_name",
                  "password_min_length", "rate_limit_email_sent", "security_update_password_require_current_password"}


def _huella_hmac(valor: str) -> str:
    return hmac.new(REF.encode(), valor.encode(), hashlib.sha256).hexdigest()


def estado_inicial() -> dict:
    """Auth del proyecto tal como se midió antes de aplicar: sin SMTP propio y con los correos por defecto."""
    estado = {
        "site_url": "https://app.qtpillo.com",
        "uri_allow_list": URLS_REMOTAS,
        "smtp_host": "", "smtp_port": None, "smtp_user": None, "smtp_pass": None,
        "smtp_admin_email": None, "smtp_sender_name": None, "smtp_max_frequency": 60,
        "external_email_enabled": True, "mailer_autoconfirm": False, "mailer_secure_email_change_enabled": True,
        "sms_autoconfirm": False, "mailer_otp_length": 6, "mailer_otp_exp": 3600,
        "password_min_length": 6, "password_required_characters": "", "password_hibp_enabled": False,
        "rate_limit_email_sent": 2,
        "security_update_password_require_current_password": False,
        "security_update_password_require_reauthentication": False,
        "mailer_notifications_password_changed_enabled": False,
        "mailer_notifications_email_changed_enabled": False,
    }
    for tipo, (asunto, contenido) in ca.PLANTILLAS.items():
        estado[asunto] = f"Default {tipo} subject"
        estado[contenido] = f"<h2>Default {tipo}</h2><p><a href=\"{{{{ .ConfirmationURL }}}}\">Go</a></p>"
    for tipo, (_, asunto, contenido) in ca.AVISOS.items():
        estado[asunto] = f"Default {tipo} notification"
        estado[contenido] = f"<h2>Default {tipo}</h2>"
    return estado


class ServidorFalso:
    """Management API en memoria: registra cada petición y aplica los PATCH como el remoto."""

    def __init__(self, estado: dict | None = None, *, fallar_patch: int | None = None,
                 ignorar: tuple[str, ...] = (), clave_como: str = "hmac") -> None:
        self.estado = estado if estado is not None else estado_inicial()
        self.peticiones: list[tuple[str, dict | None]] = []
        self.fallar_patch = fallar_patch
        self.ignorar = set(ignorar)
        self.clave_como = clave_como

    @property
    def patches(self) -> list[dict]:
        return [cuerpo for metodo, cuerpo in self.peticiones if metodo == "PATCH"]

    def __call__(self, peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.host == "api.supabase.com"
        assert peticion.url.path == f"/v1/projects/{REF}/config/auth"
        assert peticion.headers["authorization"] == f"Bearer {TOKEN}"
        if peticion.method == "GET":
            self.peticiones.append(("GET", None))
            return httpx.Response(200, json=self.estado)
        assert peticion.method == "PATCH"
        cuerpo = json.loads(peticion.content)
        self.peticiones.append(("PATCH", cuerpo))
        if self.fallar_patch == len(self.patches):
            # Un error que devuelve la clave recibida: la herramienta no debe mostrarla.
            return httpx.Response(500, json={"message": f"error interno procesando {cuerpo.get('smtp_pass', 'x')}"})
        toca_correos = any(clave.startswith(("mailer_templates_", "mailer_subjects_")) for clave in cuerpo)
        if toca_correos and not self.estado.get("smtp_host"):
            return httpx.Response(400, json={"message": "custom SMTP required to update email templates"})
        for clave, valor in cuerpo.items():
            if clave in self.ignorar:
                continue
            if clave == "smtp_pass":
                valor = _huella_hmac(valor) if self.clave_como == "hmac" else "********"
            self.estado[clave] = valor
        return httpx.Response(200, json=self.estado)


class SinRed:
    """Transporte que registra cualquier intento de conexión (las guardas deben cortar antes)."""

    def __init__(self) -> None:
        self.llamadas: list[httpx.Request] = []

    def __call__(self, peticion: httpx.Request) -> httpx.Response:
        self.llamadas.append(peticion)
        return httpx.Response(599)


_SEGUNDOS = itertools.count()


def _reloj() -> dt.datetime:
    """Un segundo más en cada corrida: cada respaldo de una misma prueba tiene nombre propio."""
    return FECHA + dt.timedelta(seconds=next(_SEGUNDOS))


def correr(argv: list[str], manejador, entorno: dict | None = None, raiz: Path | None = None) -> tuple[int, str, str]:
    salida, errores = io.StringIO(), io.StringIO()
    codigo = ca.main(argv, ENTORNO if entorno is None else entorno, salida, errores,
                     transporte=httpx.MockTransport(manejador), raiz=raiz, reloj=_reloj)
    return codigo, salida.getvalue(), errores.getvalue()


def _sin_secretos(*textos: str) -> None:
    for texto in textos:
        for secreto in (TOKEN, CLAVE_SMTP, _huella_hmac(CLAVE_SMTP)):
            assert secreto not in texto


# -----------------------------------------------------------------------------
# Estado deseado
# -----------------------------------------------------------------------------
def test_estado_deseado_sale_de_config_toml_y_de_las_plantillas():
    local = ca.leer_configuracion_local(RAIZ)
    assert local.ajustes == {
        "external_email_enabled": True,
        "mailer_autoconfirm": False,
        "sms_autoconfirm": False,
        "mailer_secure_email_change_enabled": True,
        "mailer_otp_length": 6,
        "mailer_otp_exp": 3600,
        "smtp_max_frequency": 60,
        "password_min_length": 8,
        "password_required_characters": "",
        "rate_limit_email_sent": 30,
        "security_update_password_require_reauthentication": False,
        "security_update_password_require_current_password": True,
    }
    assert [p.tipo for p in local.plantillas] == list(ca.PLANTILLAS)
    assert [a.tipo for a in local.avisos] == list(ca.AVISOS) and all(a.habilitada for a in local.avisos)
    for plantilla in (*local.plantillas, *local.avisos):
        assert plantilla.contenido == plantilla.ruta.read_text(encoding="utf-8")
        assert "\r" not in plantilla.contenido


@pytest.mark.parametrize(("texto", "segundos"), [("60s", 60), ("1s", 1), ("1m30s", 90), ("1h", 3600), ("2h5m", 7500)])
def test_duracion_con_sintaxis_de_go(texto, segundos):
    assert ca.segundos_de_duracion(texto) == segundos


@pytest.mark.parametrize("texto", ["", "60", "1d", "s", "1.5s", "-1s"])
def test_duracion_invalida_es_guarda(texto):
    with pytest.raises(ca.ErrorGuarda):
        ca.segundos_de_duracion(texto)


def test_union_de_urls_conserva_el_orden_y_nunca_quita():
    remoto = "https://otro.example.com/**,https://app.qtpillo.com"
    unida = ca.lista_urls(ca.unir_urls(remoto))
    assert unida[:2] == ["https://otro.example.com/**", "https://app.qtpillo.com"]
    assert set(ca.ORIGENES_PERMITIDOS) <= set(unida) and len(unida) == len(set(unida)) == 7
    assert ca.unir_urls(URLS_REMOTAS) == URLS_REMOTAS
    assert ca.lista_urls(ca.unir_urls(None)) == list(ca.ORIGENES_PERMITIDOS)


def test_secreto_nunca_se_muestra():
    entorno = ca.leer_entorno(ENTORNO, necesita_smtp=True)
    for texto in (repr(entorno), str(entorno), f"{entorno.token}", f"{entorno.smtp.clave:>20}", repr(entorno.smtp)):
        _sin_secretos(texto)
    assert entorno.smtp.clave.revelar() == CLAVE_SMTP and entorno.smtp.puerto == 465


def test_huella_de_la_clave_smtp_es_hmac_con_el_ref():
    assert ca.huella_clave_smtp(REF, CLAVE_SMTP) == _huella_hmac(CLAVE_SMTP)
    remoto = {"smtp_pass": _huella_hmac(CLAVE_SMTP)}
    assert ca.diferencias({"smtp_pass": ca.Secreto(CLAVE_SMTP)}, remoto, REF) == []
    otra = ca.diferencias({"smtp_pass": ca.Secreto("otra")}, remoto, REF)
    assert otra == [ca.Cambio("smtp_pass", "(definida, distinta)", "(definida)")]
    sin_huella = ca.diferencias({"smtp_pass": ca.Secreto(CLAVE_SMTP)}, {"smtp_pass": "****"}, REF)
    assert sin_huella[0].antes == "(definida, sin huella comparable)"


# -----------------------------------------------------------------------------
# Guardas: código 2 sin red
# -----------------------------------------------------------------------------
def test_ref_ajeno_termina_con_2_sin_red():
    red = SinRed()
    codigo, salida, errores = correr([], red, {**ENTORNO, "SUPABASE_PROJECT_REF": OTRO_REF})
    assert codigo == 2 and red.llamadas == [] and salida == ""
    assert "refs permitidos" in errores
    _sin_secretos(errores)


def test_lista_explicita_de_refs_manda_y_se_valida():
    red = SinRed()
    assert correr(["--dry-run"], red, {**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": OTRO_REF})[0] == 2
    assert correr(["--dry-run"], red, {**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": "No-Valido"})[0] == 2
    assert correr(["--dry-run"], red, {**ENTORNO, "SUPABASE_PROJECT_REF": "corto"})[0] == 2
    assert red.llamadas == []


@pytest.mark.parametrize("puerto", ["25", "2525", "abc", "", "0", "-465", "465.0"])
def test_puerto_smtp_fuera_de_la_lista_termina_con_2_sin_red(puerto):
    red = SinRed()
    codigo, _, errores = correr(["--dry-run"], red, {**ENTORNO, "SMTP_PORT": puerto})
    assert codigo == 2 and red.llamadas == []
    assert "SMTP_PORT" in errores


@pytest.mark.parametrize("puerto", ["465", "587", "2465", "2587"])
def test_puertos_smtp_de_resend_admitidos(puerto):
    assert ca.validar_puerto_smtp(puerto) == int(puerto)


def test_falta_una_variable_se_nombra_sin_valores():
    red = SinRed()
    entorno = {clave: valor for clave, valor in ENTORNO.items() if clave not in ("SMTP_PASS", "SUPABASE_ACCESS_TOKEN")}
    codigo, _, errores = correr(["--dry-run"], red, entorno)
    assert codigo == 2 and red.llamadas == []
    assert "SMTP_PASS" in errores and "SUPABASE_ACCESS_TOKEN" in errores
    _sin_secretos(errores)


def test_solo_plantillas_no_exige_variables_smtp():
    servidor = ServidorFalso()
    entorno = {"SUPABASE_PROJECT_REF": REF, "SUPABASE_ACCESS_TOKEN": TOKEN}
    codigo, salida, _ = correr(["--dry-run", "--solo", "plantillas"], servidor, entorno)
    assert codigo == 0 and servidor.patches == []
    assert "smtp" not in json.loads(salida)["cambios"]


def test_remitente_y_host_invalidos_son_guarda():
    red = SinRed()
    assert correr(["--dry-run"], red, {**ENTORNO, "SMTP_REMITENTE": "no-es-correo"})[0] == 2
    assert correr(["--dry-run"], red, {**ENTORNO, "SMTP_HOST": "smtps://smtp.resend.com:465"})[0] == 2
    assert correr(["--dry-run"], red, {**ENTORNO, "SMTP_NOMBRE": "QTPillo\nBcc: x@y.z"})[0] == 2
    assert red.llamadas == []


def test_respaldo_dentro_del_repositorio_se_rechaza_sin_red(tmp_path):
    red = SinRed()
    dentro = RAIZ / "infra" / "supabase-remoto" / "respaldo-prohibido.json"
    codigo, _, errores = correr(["--respaldo", str(dentro)], red)
    assert codigo == 2 and red.llamadas == [] and not dentro.exists()
    assert "--respaldo" in errores
    existente = tmp_path / "ya.json"
    existente.write_text("{}", encoding="utf-8")
    assert correr(["--respaldo", str(existente)], red)[0] == 2
    assert existente.read_text(encoding="utf-8") == "{}"
    assert correr(["--respaldo", str(tmp_path / "no-existe" / "r.json")], red)[0] == 2
    assert red.llamadas == []


def test_respaldo_nunca_sobreescribe(tmp_path):
    ruta = tmp_path / "r.json"
    ca.escribir_respaldo(ruta, {"a": 1})
    with pytest.raises(ca.ErrorGuarda):
        ca.escribir_respaldo(ruta, {"a": 2})
    assert json.loads(ruta.read_text(encoding="utf-8")) == {"a": 1}


def test_respaldo_en_otro_arbol_git_se_rechaza(tmp_path):
    otro_arbol = tmp_path / "repo"
    otro_arbol.mkdir()
    with pytest.raises(ca.ErrorGuarda):
        ca.ruta_respaldo(str(otro_arbol / "r.json"), RAIZ, REF, FECHA, repositorio=lambda _: otro_arbol)
    ruta = ca.ruta_respaldo(str(tmp_path), RAIZ, REF, FECHA, repositorio=lambda _: None)
    assert ruta == tmp_path.resolve() / f"qtpillo-auth-respaldo-{REF}-20260929T120000Z.json"


def test_config_toml_roto_es_guarda_sin_red(tmp_path):
    copia = tmp_path / "repo"
    shutil.copytree(RAIZ / "supabase" / "templates", copia / "supabase" / "templates")
    configuracion = (RAIZ / "supabase" / "config.toml").read_text(encoding="utf-8")
    red = SinRed()
    (copia / "supabase" / "config.toml").write_text(
        configuracion.replace('content_path = "./templates/aviso_correo.html"', 'content_path = "./templates/no-existe.html"'),
        encoding="utf-8")
    assert correr(["--dry-run"], red, raiz=copia)[0] == 2
    (copia / "supabase" / "config.toml").write_text(
        configuracion.replace('subject = "Tu acceso a QTPillo"', 'subject = "Tu código {{ .Token }}"'), encoding="utf-8")
    codigo, _, errores = correr(["--dry-run"], red, raiz=copia)
    assert codigo == 2 and "subject" in errores
    (copia / "supabase" / "config.toml").write_text(
        configuracion.replace('content_path = "./supabase/templates/invitacion.html"', 'content_path = "./supabase/config.toml"'),
        encoding="utf-8")
    assert correr(["--dry-run"], red, raiz=copia)[0] == 2
    assert red.llamadas == []


# -----------------------------------------------------------------------------
# Dry-run, orden de los PATCH, idempotencia
# -----------------------------------------------------------------------------
def test_dry_run_solo_lee_y_muestra_el_diff_sin_secretos():
    servidor = ServidorFalso()
    codigo, salida, errores = correr(["--dry-run"], servidor)
    assert codigo == 0
    assert servidor.peticiones == [("GET", None)]
    resumen = json.loads(salida)
    assert resumen["modo"] == "dry-run" and resumen["respaldo"] is None
    assert set(resumen["cambios"]["smtp"]) == CLAVES_PATCH_1
    assert len(resumen["cambios"]["plantillas"]) == 18
    assert "smtp_pass" in errores and "(sin definir) -> (definida)" in errores
    assert "sha256:" in errores and '"smtp.resend.com"' in errores
    assert "dry-run: sin PATCH" in errores
    _sin_secretos(salida, errores)


def test_aplica_patch_1_y_despues_patch_2_con_comprobacion_y_respaldo(tmp_path):
    servidor = ServidorFalso()
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0, errores
    assert [metodo for metodo, _ in servidor.peticiones] == ["GET", "PATCH", "GET", "PATCH", "GET"]
    patch_1, patch_2 = servidor.patches
    assert set(patch_1) == CLAVES_PATCH_1
    assert patch_1["smtp_pass"] == CLAVE_SMTP and patch_1["smtp_port"] == "465"
    assert patch_1["password_min_length"] == 8 and patch_1["rate_limit_email_sent"] == 30
    assert patch_1["security_update_password_require_current_password"] is True
    assert not any(clave.startswith(("mailer_templates_", "mailer_subjects_", "mailer_notifications_")) for clave in patch_1)
    assert all(clave.startswith(("mailer_templates_", "mailer_subjects_", "mailer_notifications_")) for clave in patch_2)
    assert len(patch_2) == 18

    local = ca.leer_configuracion_local(RAIZ)
    for plantilla in local.plantillas:
        _, contenido = ca.PLANTILLAS[plantilla.tipo]
        assert servidor.estado[contenido] == plantilla.contenido
    assert servidor.estado["mailer_notifications_password_changed_enabled"] is True
    assert servidor.estado["mailer_subjects_recovery"] == "Crea una contraseña nueva en QTPillo"

    resumen = json.loads(salida)
    assert resumen["aplicados"] == ["smtp", "plantillas"] and resumen["smtp_pass"] == "comprobada"
    assert resumen["huellas"] == ca.huellas_locales(local)
    respaldo = Path(resumen["respaldo"])
    assert respaldo.parent == tmp_path.resolve() and respaldo.name.startswith(f"qtpillo-auth-respaldo-{REF}-")
    datos = json.loads(respaldo.read_text(encoding="utf-8"))
    assert datos["ref"] == REF and datos["claves"]["smtp_pass"] == "(sin definir)"
    assert datos["claves"]["password_min_length"] == 6 and datos["claves"]["rate_limit_email_sent"] == 2
    assert datos["claves"]["mailer_subjects_confirmation"] == "Default confirmation subject"
    _sin_secretos(salida, errores, respaldo.read_text(encoding="utf-8"))


def test_segunda_corrida_no_cambia_nada(tmp_path):
    servidor = ServidorFalso()
    assert correr(["--respaldo", str(tmp_path)], servidor)[0] == 0
    antes = len(servidor.peticiones)
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0
    assert servidor.peticiones[antes:] == [("GET", None)]
    assert "sin cambios" in errores
    resumen = json.loads(salida)
    assert resumen["cambios"] == {"smtp": [], "plantillas": []} and resumen["respaldo"] is None
    assert len(list(tmp_path.iterdir())) == 1  # un solo respaldo: el de la primera corrida


def test_cambiar_una_plantilla_solo_parchea_sus_claves(tmp_path):
    """Con todo aplicado salvo el aviso de contraseña (asunto y contenido anteriores), el PATCH 2 lleva exactamente
    esas dos claves y el PATCH 1 no se envía."""
    servidor = ServidorFalso()
    assert correr(["--respaldo", str(tmp_path)], servidor)[0] == 0
    _, clave_asunto, clave_contenido = ca.AVISOS["password_changed"]
    servidor.estado[clave_asunto] = "Se cambió la contraseña de tu cuenta de QTPillo"
    servidor.estado[clave_contenido] = "<p>versión anterior del aviso</p>"
    previas = len(servidor.patches)

    codigo, salida, errores = correr(["--dry-run"], servidor)
    assert codigo == 0, errores
    assert json.loads(salida)["cambios"] == {"smtp": [], "plantillas": [clave_asunto, clave_contenido]}
    assert '"Se cambió la contraseña de tu cuenta de QTPillo" -> "Se creó o se cambió la contraseña' in errores
    assert len(servidor.patches) == previas

    codigo, salida, _ = correr(["--solo", "plantillas", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 0
    assert set(servidor.patches[-1]) == {clave_asunto, clave_contenido}
    local = ca.leer_configuracion_local(RAIZ)
    assert json.loads(salida)["huellas"]["password_changed"] == ca.huellas_locales(local)["password_changed"]


def test_uri_allow_list_se_amplia_por_union_sin_quitar(tmp_path):
    estado = estado_inicial()
    estado["uri_allow_list"] = "https://otro.example.com/**,https://app.qtpillo.com,https://app.qtpillo.com/**"
    servidor = ServidorFalso(estado)
    codigo, _, errores = correr(["--solo", "smtp", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 0, errores
    enviada = ca.lista_urls(servidor.patches[0]["uri_allow_list"])
    assert enviada[:3] == ["https://otro.example.com/**", "https://app.qtpillo.com", "https://app.qtpillo.com/**"]
    assert set(ca.ORIGENES_PERMITIDOS) <= set(enviada)
    assert "se añaden https://backoffice.qtpillo.com" in errores


def test_autoconfirmacion_de_sms_activa_en_el_remoto_se_apaga_en_el_patch_1(tmp_path):
    estado = estado_inicial()
    estado["sms_autoconfirm"] = True  # con ella activa, /signup respondería 422 user_already_exists
    servidor = ServidorFalso(estado)
    codigo, _, errores = correr(["--solo", "smtp", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 0, errores
    assert servidor.patches[0]["sms_autoconfirm"] is False
    assert set(servidor.patches[0]) == CLAVES_PATCH_1 | {"sms_autoconfirm"}
    assert "sms_autoconfirm" in errores and "true -> false" in errores
    assert servidor.estado["sms_autoconfirm"] is False


def test_solo_smtp_no_toca_plantillas(tmp_path):
    servidor = ServidorFalso()
    codigo, salida, _ = correr(["--solo", "smtp", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 0
    assert [metodo for metodo, _ in servidor.peticiones] == ["GET", "PATCH", "GET"]
    assert set(servidor.patches[0]) == CLAVES_PATCH_1
    assert json.loads(salida)["aplicados"] == ["smtp"]
    assert servidor.estado["mailer_subjects_confirmation"] == "Default confirmation subject"


def test_solo_plantillas_sin_smtp_propio_no_parchea(tmp_path):
    servidor = ServidorFalso()
    codigo, _, errores = correr(["--solo", "plantillas", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 1 and servidor.patches == []
    assert "--solo smtp" in errores
    assert list(tmp_path.iterdir()) == []


def test_solo_plantillas_con_smtp_aplicado(tmp_path):
    servidor = ServidorFalso()
    assert correr(["--solo", "smtp", "--respaldo", str(tmp_path)], servidor)[0] == 0
    codigo, salida, _ = correr(["--solo", "plantillas", "--respaldo", str(tmp_path)], servidor)
    assert codigo == 0
    assert len(servidor.patches) == 2 and len(servidor.patches[1]) == 18
    assert json.loads(salida)["aplicados"] == ["plantillas"]


# -----------------------------------------------------------------------------
# Fallos: PATCH 1 detiene, comprobación posterior, errores sin secretos
# -----------------------------------------------------------------------------
def test_fallo_del_patch_1_detiene_y_no_muestra_la_clave(tmp_path):
    servidor = ServidorFalso(fallar_patch=1)
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 1 and salida == ""
    assert [metodo for metodo, _ in servidor.peticiones] == ["GET", "PATCH"]
    assert "PATCH config/auth 500" in errores and "***" in errores
    assert len(list(tmp_path.iterdir())) == 1  # el respaldo previo queda
    _sin_secretos(salida, errores)


def test_patch_1_que_no_se_refleja_detiene_antes_del_patch_2(tmp_path):
    servidor = ServidorFalso(ignorar=("rate_limit_email_sent",))
    codigo, _, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 1
    assert [metodo for metodo, _ in servidor.peticiones] == ["GET", "PATCH", "GET"]
    assert "rate_limit_email_sent" in errores


def test_clave_smtp_sin_huella_comparable_se_avisa_sin_fallar(tmp_path):
    servidor = ServidorFalso(clave_como="mascara")
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0
    assert json.loads(salida)["smtp_pass"] == "no_comprobable"
    assert "no se pudo comprobar" in errores


def test_token_rechazado_es_fallo_1_sin_secretos():
    def rechazar(peticion: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"message": f"invalid token {TOKEN}"})

    codigo, salida, errores = correr(["--dry-run"], rechazar)
    assert codigo == 1 and "401" in errores
    _sin_secretos(salida, errores)


def test_error_de_red_es_fallo_1_sin_detalles():
    def caer(peticion: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"no se pudo conectar ({TOKEN})")

    codigo, _, errores = correr(["--dry-run"], caer)
    assert codigo == 1 and "ConnectError" in errores
    _sin_secretos(errores)


# -----------------------------------------------------------------------------
# DNS del remitente (DoH)
# -----------------------------------------------------------------------------
DKIM = '"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC" "7f3aPrueba"'
SPF_FORGE = '"v=spf1 ip4:192.0.2.10 ip4:192.0.2.11 ip4:198.51.100.0/24 ~all"'
# Esquema vigente de Resend: send y rsend son CNAME al proveedor, cuyo destino publica el MX y el SPF.
ZONA_CNAME = {
    "resend._domainkey.qtpillo.com": {"TXT": [DKIM]},
    "send.qtpillo.com": {"CNAME": "send.forge.rmta.net"},
    "send.forge.rmta.net": {"MX": ["10 feedback.forge.rmta.net."], "TXT": [SPF_FORGE]},
    "rsend.qtpillo.com": {"CNAME": "rsend.forge.rmta.net"},
    "rsend.forge.rmta.net": {"MX": ["10 feedback-smtp.us-east-1.amazonses.com."],
                             "TXT": ['"v=spf1 include:amazonses.com ~all"']},
    "_dmarc.qtpillo.com": {"TXT": ['"v=DMARC1; p=none;"']},
}
# Esquema con MX y TXT escritos en el propio subdominio (sin CNAME), de cualquier proveedor.
ZONA_DIRECTA = {
    "resend._domainkey.qtpillo.com": {"TXT": [DKIM]},
    "send.qtpillo.com": {"MX": ["10 mx.proveedor.example."], "TXT": ['"v=spf1 include:proveedor.example ~all"']},
}


class DnsFalso:
    """DoH (JSON de Cloudflare) en memoria: sigue los CNAME como un resolutor y responde la cadena más los registros
    del tipo pedido; un nombre ausente es NXDOMAIN (Status 3), también al final de una cadena."""

    def __init__(self, zona: dict[str, dict]) -> None:
        self.zona = zona
        self.peticiones: list[httpx.Request] = []

    def __call__(self, peticion: httpx.Request) -> httpx.Response:
        self.peticiones.append(peticion)
        assert peticion.url.host == "cloudflare-dns.com" and peticion.url.path == "/dns-query"
        assert "authorization" not in peticion.headers
        assert peticion.headers["accept"] == "application/dns-json"
        actual, tipo = peticion.url.params["name"].rstrip(".").lower(), peticion.url.params["type"]
        respuestas: list[dict] = []
        for _ in range(8):
            datos = self.zona.get(actual)
            if datos is None:
                return httpx.Response(200, json={"Status": 3, **({"Answer": respuestas} if respuestas else {})})
            if "CNAME" in datos:
                respuestas.append({"name": f"{actual}.", "type": 5, "TTL": 300, "data": f"{datos['CNAME']}."})
                actual = datos["CNAME"]
                continue
            codigo = {"TXT": 16, "MX": 15}[tipo]
            respuestas += [{"name": f"{actual}.", "type": codigo, "TTL": 300, "data": dato} for dato in datos.get(tipo, [])]
            return httpx.Response(200, json={"Status": 0, "Answer": respuestas})
        raise AssertionError("bucle de CNAME")


def _informe(salida: str) -> tuple[dict, dict]:
    informe = json.loads(salida)
    return informe, {(c["nombre"], c["tipo"]): c for c in informe["comprobaciones"]}


def _sin_proponer_registros(texto: str) -> None:
    """Nunca se sugiere crear o añadir un MX o un TXT (en un nombre con CNAME serían inválidos)."""
    assert not re.search(r"\b(crea|crear|cree|añade|añadir|agrega|agregar)\b[^.;]*\b(MX|TXT)\b", texto, re.IGNORECASE)


def test_verificar_dns_sigue_los_cname_del_esquema_vigente_de_resend():
    dns = DnsFalso(ZONA_CNAME)
    codigo, salida, errores = correr(["--verificar-dns"], dns)
    assert codigo == 0, errores
    informe, detalles = _informe(salida)
    assert informe["dominio"] == "qtpillo.com" and informe["listo"] is True
    envio = detalles[("send.qtpillo.com", "MX")]
    assert envio["ok"] is True and envio["cname"] == ["send.forge.rmta.net"]
    assert envio["detalle"] == "vía CNAME send.forge.rmta.net: 10 feedback.forge.rmta.net"
    spf = detalles[("send.qtpillo.com", "TXT")]
    assert spf["detalle"] == "vía CNAME send.forge.rmta.net: v=spf1 ip4:192.0.2.10 ip4:192.0.2.11 ip4:198.51.100.0/24 ~all"
    assert detalles[("rsend.qtpillo.com", "MX")]["detalle"].endswith("10 feedback-smtp.us-east-1.amazonses.com")
    assert detalles[("{send,rsend}.qtpillo.com", "MX+TXT")]["detalle"] == "completos: send, rsend"
    assert detalles[("resend._domainkey.qtpillo.com", "TXT")]["detalle"] == "presente"
    assert detalles[("_dmarc.qtpillo.com", "TXT")]["detalle"] == "v=DMARC1; p=none;"
    assert len(dns.peticiones) == 6
    assert "vía CNAME send.forge.rmta.net" in errores
    _sin_secretos(salida, errores)


def test_verificar_dns_acepta_mx_y_txt_directos_de_cualquier_proveedor():
    codigo, salida, errores = correr(["--verificar-dns"], DnsFalso(ZONA_DIRECTA))
    assert codigo == 0, errores
    informe, detalles = _informe(salida)
    assert informe["listo"] is True
    assert detalles[("send.qtpillo.com", "MX")] | {"detalle": None} == {
        "nombre": "send.qtpillo.com", "tipo": "MX", "proposito": "rebotes de send", "obligatoria": False,
        "ok": True, "detalle": None, "cname": []}
    assert detalles[("send.qtpillo.com", "MX")]["detalle"] == "10 mx.proveedor.example"
    # rsend no existe y DMARC falta: avisos, no bloquean.
    assert detalles[("rsend.qtpillo.com", "MX")]["ok"] is False
    assert detalles[("{send,rsend}.qtpillo.com", "MX+TXT")]["detalle"] == "completos: send"
    assert "aviso" in errores and "DMARC" in errores
    _sin_proponer_registros(errores + salida)


def test_verificar_dns_cname_sin_registros_no_propone_crearlos():
    zona = {
        "resend._domainkey.qtpillo.com": {"TXT": [DKIM]},
        "send.qtpillo.com": {"CNAME": "send.forge.rmta.net"},
        "send.forge.rmta.net": {},  # el destino existe pero no publica MX ni TXT
        "rsend.qtpillo.com": {"CNAME": "rsend.no-existe.example"},  # destino inexistente: NXDOMAIN con la cadena
    }
    codigo, salida, errores = correr(["--verificar-dns"], DnsFalso(zona))
    assert codigo == 1
    informe, detalles = _informe(salida)
    assert informe["listo"] is False
    assert detalles[("send.qtpillo.com", "MX")]["detalle"] == (
        "falta: send.qtpillo.com es CNAME de send.forge.rmta.net; el registro lo publica ese destino y se revisa en "
        "Resend (un nombre con CNAME no admite otros registros)")
    assert detalles[("rsend.qtpillo.com", "TXT")]["cname"] == ["rsend.no-existe.example"]
    assert detalles[("rsend.qtpillo.com", "TXT")]["detalle"].startswith("falta: rsend.qtpillo.com es CNAME de")
    assert detalles[("{send,rsend}.qtpillo.com", "MX+TXT")]["ok"] is False
    _sin_proponer_registros(errores + salida)


def test_verificar_dns_basta_un_subdominio_completo():
    zona = {**ZONA_CNAME, "send.forge.rmta.net": {"MX": ["10 feedback.forge.rmta.net."]}}  # send sin SPF
    codigo, salida, errores = correr(["--verificar-dns"], DnsFalso(zona))
    assert codigo == 0, errores
    _, detalles = _informe(salida)
    assert detalles[("send.qtpillo.com", "TXT")]["ok"] is False
    assert detalles[("{send,rsend}.qtpillo.com", "MX+TXT")]["detalle"] == "completos: rsend"


def test_verificar_dns_sin_dkim_falla_y_dmarc_es_informativo():
    sin_dkim = {nombre: datos for nombre, datos in ZONA_CNAME.items() if nombre != "resend._domainkey.qtpillo.com"}
    codigo, salida, errores = correr(["--verificar-dns"], DnsFalso(sin_dkim))
    assert codigo == 1 and json.loads(salida)["listo"] is False
    assert "falta: revisar los registros DNS que Resend indica para el dominio" in errores
    clave_vacia = {**ZONA_CNAME, "resend._domainkey.qtpillo.com": {"TXT": ['"v=DKIM1; k=rsa; p="']}}
    assert correr(["--verificar-dns"], DnsFalso(clave_vacia))[0] == 1
    sin_dmarc = {nombre: datos for nombre, datos in ZONA_CNAME.items() if nombre != "_dmarc.qtpillo.com"}
    codigo, salida, errores = correr(["--verificar-dns"], DnsFalso(sin_dmarc))
    assert codigo == 0 and json.loads(salida)["listo"] is True
    assert re.search(r"aviso\s+TXT\s+_dmarc\.qtpillo\.com", errores)


def test_verificar_dns_usa_el_dominio_del_remitente_y_se_usa_sola():
    dns = DnsFalso({})
    codigo, salida, _ = correr(["--verificar-dns"], dns, {**ENTORNO, "SMTP_REMITENTE": "avisos@ejemplo.org"})
    assert codigo == 1 and json.loads(salida)["dominio"] == "ejemplo.org"
    assert {p.url.params["name"] for p in dns.peticiones} == {
        "resend._domainkey.ejemplo.org", "send.ejemplo.org", "rsend.ejemplo.org", "_dmarc.ejemplo.org"}
    red = SinRed()
    assert correr(["--verificar-dns", "--dry-run"], red)[0] == 2
    assert correr(["--verificar-dns", "--solo", "smtp"], red)[0] == 2
    assert red.llamadas == []


def test_doh_con_error_del_resolutor_es_fallo_1():
    def servfail(peticion: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"Status": 2})

    codigo, _, errores = correr(["--verificar-dns"], servfail)
    assert codigo == 1 and "Status 2" in errores


def test_texto_txt_une_fragmentos_y_mx_se_normaliza():
    assert ca.texto_txt('"v=DKIM1; p=abc" "def"') == "v=DKIM1; p=abcdef"
    assert ca.texto_txt("sin comillas") == "sin comillas"
    assert ca.registros_mx(["10 Feedback.Forge.RMTA.net.", "basura", "x host.example."]) == ["10 feedback.forge.rmta.net"]
