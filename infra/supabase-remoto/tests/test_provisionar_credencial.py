"""Pruebas de infra/supabase-remoto/provisionar_credencial.py.

Sin red y sin proyecto remoto: el verificador SCRAM se contrasta con el vector publicado en el RFC 7677 §3
y con una derivación independiente; el flujo completo corre con una conexión simulada. La única prueba que
toca una base es la del PostgreSQL 17 local (127.0.0.1:5432, usuario postgres): crea el rol temporal
qtpillo_prueba_scram, le fija el verificador calculado aquí, comprueba que la contraseña en claro abre
sesión y que libpq deriva las mismas claves, y borra el rol. No es el arnés de migraciones y se omite si
no hay servidor local.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import os
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import provisionar_credencial as pc  # noqa: E402

REF = "tbfavkyhghnxzjtbtedt"
OTRO_REF = "abcdefghijklmnopqrst"
POOLER = "aws-0-us-east-2.pooler.supabase.com"
CLAVE_ADMIN = "clave-admin-secreta-XYZ"
URL_ADMIN_POOLER = f"postgresql://postgres.{REF}:{CLAVE_ADMIN}@{POOLER}:5432/postgres?sslmode=require"
URL_ADMIN_DIRECTA = f"postgresql://postgres:{CLAVE_ADMIN}@db.{REF}.supabase.co:5432/postgres?sslmode=require"
ENTORNO = {"SUPABASE_PROJECT_REF": REF, "SUPABASE_POOL": URL_ADMIN_POOLER}
ADMIN_LOCAL = os.environ.get("QTPILLO_TEST_PG_ADMIN_URL", "postgresql://postgres:postgres@127.0.0.1:5432/postgres")
ROL_PRUEBA = "qtpillo_prueba_scram"


# -----------------------------------------------------------------------------
# SCRAM-SHA-256 y SASLprep
# -----------------------------------------------------------------------------
def test_vector_rfc7677_reproduce_prueba_de_cliente_y_firma_de_servidor():
    """RFC 7677 §3: usuario 'user', contraseña 'pencil'. Si nuestras claves fueran distintas, la prueba publicada no saldría."""
    salt = base64.b64decode("W22ZaJ0SNY7soEsUEjb6gQ==")
    claves = pc.derivar_claves_scram("pencil", salt, 4096)
    nonce_c = "rOprNGfwEbeRWgbNEkqO"
    nonce_s = "rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0"
    mensaje_auth = (
        f"n=user,r={nonce_c},r={nonce_s},s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,c=biws,r={nonce_s}"
    ).encode()
    firma_cliente = hmac.new(claves.stored_key, mensaje_auth, hashlib.sha256).digest()
    prueba_cliente = bytes(a ^ b for a, b in zip(claves.client_key, firma_cliente))
    firma_servidor = hmac.new(claves.server_key, mensaje_auth, hashlib.sha256).digest()
    assert base64.b64encode(prueba_cliente).decode() == "dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ="
    assert base64.b64encode(firma_servidor).decode() == "6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4="


def test_verificador_tiene_el_formato_de_pg_authid_y_coincide_con_derivacion_independiente():
    salt = bytes(range(16))
    verificador = pc.construir_verificador_scram("Contrasena-De-Prueba_123", salt=salt)
    assert verificador.startswith("SCRAM-SHA-256$4096:")
    partes = pc.descomponer_verificador(verificador)
    assert partes.iteraciones == 4096 and partes.salt == salt
    salted = hashlib.pbkdf2_hmac("sha256", b"Contrasena-De-Prueba_123", salt, 4096)
    assert partes.stored_key == hashlib.sha256(hmac.new(salted, b"Client Key", hashlib.sha256).digest()).digest()
    assert partes.server_key == hmac.new(salted, b"Server Key", hashlib.sha256).digest()
    assert len(partes.stored_key) == 32 and len(partes.server_key) == 32


def test_verificador_sin_salt_usa_salt_aleatorio_de_16_bytes_y_nunca_se_repite():
    a = pc.descomponer_verificador(pc.construir_verificador_scram("x"))
    b = pc.descomponer_verificador(pc.construir_verificador_scram("x"))
    assert len(a.salt) == 16 and a.salt != b.salt and a.stored_key != b.stored_key


def test_descomponer_verificador_rechaza_texto_plano_y_md5():
    for texto in ("contrasena", "md5abcdef", "SCRAM-SHA-256$4096:abc", "SCRAM-SHA-1$4096:a$b:c"):
        with pytest.raises(ValueError):
            pc.descomponer_verificador(texto)


def test_saslprep_mapea_normaliza_y_prohibe():
    assert pc.normalizar_saslprep("abc-XYZ_09") == "abc-XYZ_09"
    assert pc.normalizar_saslprep("a b") == "a b"  # espacio no ASCII → espacio
    assert pc.normalizar_saslprep("a­b") == "ab"  # soft hyphen (B.1) → nada
    assert pc.normalizar_saslprep("ﬀ") == "ff"  # NFKC
    with pytest.raises(ValueError):
        pc.normalizar_saslprep("a\x07b")  # control ASCII (C.2.1)
    with pytest.raises(ValueError):
        pc.normalizar_saslprep("אa")  # RandALCat + LCat mezclados
    # Igual que pg_saslprep: una contraseña rechazada se usa tal cual, no se descarta.
    assert pc.contrasena_preparada("a\x07b") == b"a\x07b"
    assert pc.contrasena_preparada("ﬀ") == b"ff"


def test_contrasena_generada_es_ascii_urlsafe_y_larga():
    clave = pc.generar_contrasena()
    assert len(clave) >= 43 and clave.isascii()
    assert quote(clave, safe="") == clave  # no necesita escape en la URL


# -----------------------------------------------------------------------------
# Lista blanca y guardas de proyecto
# -----------------------------------------------------------------------------
@pytest.mark.parametrize("rol", ["qtpillo_worker", "postgres", "", None, "QTPILLO_API", "qtpillo_api; drop role x", "anon"])
def test_lista_blanca_rechaza_todo_lo_que_no_sea_api_o_simulador(rol):
    with pytest.raises(pc.ErrorGuarda) as info:
        pc.validar_rol(rol)
    assert info.value.codigo == 2


def test_lista_blanca_acepta_los_dos_roles():
    assert pc.validar_rol("qtpillo_api") == "qtpillo_api"
    assert pc.validar_rol("qtpillo_simulador") == "qtpillo_simulador"


def test_worker_termina_con_2_sin_intentar_conectar(monkeypatch, tmp_path):
    monkeypatch.setattr(pc, "conectar_admin", lambda *_: pytest.fail("no debe conectar"))
    err = io.StringIO()
    codigo = pc.main(["--rol", "qtpillo_worker", "--salida", str(tmp_path / "s.env")], ENTORNO, io.StringIO(), err)
    assert codigo == 2
    assert "qtpillo_worker" in err.getvalue() and CLAVE_ADMIN not in err.getvalue()


def test_ref_del_entorno_debe_estar_en_los_permitidos():
    assert pc.validar_ref(ENTORNO) == REF
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_ref({"SUPABASE_PROJECT_REF": OTRO_REF, "SUPABASE_POOL": URL_ADMIN_POOLER})
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_ref({"SUPABASE_POOL": URL_ADMIN_POOLER})
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_ref({**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": OTRO_REF})
    assert pc.validar_ref({**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": f"{OTRO_REF},{REF}"}) == REF
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_ref({**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": "Mayusculas-No"})


def test_url_admin_acepta_pooler_del_ref_y_directa():
    pooler = pc.validar_url_admin(URL_ADMIN_POOLER, REF)
    assert pooler.es_pooler and pooler.usuario == f"postgres.{REF}" and pooler.host == POOLER and pooler.sslmode == "require"
    directa = pc.validar_url_admin(URL_ADMIN_DIRECTA, REF)
    assert not directa.es_pooler and directa.host == f"db.{REF}.supabase.co" and directa.puerto == 5432
    sin_sslmode = pc.validar_url_admin(f"postgresql://postgres:{CLAVE_ADMIN}@{REF}.supabase.co/postgres", REF)
    assert sin_sslmode.sslmode is None and sin_sslmode.base == "postgres"
    assert CLAVE_ADMIN not in repr(pooler)


@pytest.mark.parametrize(
    "url",
    [
        None,
        "",
        f"mysql://postgres:{CLAVE_ADMIN}@db.{REF}.supabase.co/postgres",
        f"postgresql://postgres:{CLAVE_ADMIN}@db.{OTRO_REF}.supabase.co/postgres",
        f"postgresql://postgres:{CLAVE_ADMIN}@evil.example.com/postgres",
        f"postgresql://postgres:{CLAVE_ADMIN}@db.{REF}.supabase.co.evil.example.com/postgres",
        f"postgresql://postgres.{OTRO_REF}:{CLAVE_ADMIN}@{POOLER}:5432/postgres",
        f"postgresql://postgres:{CLAVE_ADMIN}@{POOLER}:5432/postgres",
        f"postgresql://qtpillo_worker.{REF}:{CLAVE_ADMIN}@{POOLER}:5432/postgres",
        f"postgresql://qtpillo_worker:{CLAVE_ADMIN}@db.{REF}.supabase.co/postgres",
        f"postgresql://postgres:{CLAVE_ADMIN}@db.{REF}.supabase.co/postgres?sslmode=disable",
        f"postgresql://postgres:{CLAVE_ADMIN}@db.{REF}.supabase.co/postgres?sslmode=prefer",
        f"postgresql://postgres:{CLAVE_ADMIN}@127.0.0.1:5432/postgres",
    ],
)
def test_url_admin_rechaza_otros_proyectos_usuarios_y_sin_tls(url):
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_url_admin(url, REF)


def test_planificar_rechaza_url_de_otro_ref_sin_conectar(monkeypatch):
    monkeypatch.setattr(pc, "conectar_admin", lambda *_: pytest.fail("no debe conectar"))
    entorno = {"SUPABASE_PROJECT_REF": REF, "SUPABASE_DB_URL": f"postgresql://postgres:{CLAVE_ADMIN}@db.{OTRO_REF}.supabase.co/postgres"}
    assert pc.main(["--rol", "qtpillo_simulador", "--dry-run"], entorno, io.StringIO(), io.StringIO()) == 2


def test_enmascarar_host_y_mensaje_seguro():
    assert pc.enmascarar_host(POOLER) == "aws-***.pooler.supabase.com"
    assert pc.enmascarar_host(f"db.{REF}.supabase.co") == f"db***.{REF}.supabase.co"
    assert pc.enmascarar_host("localhost") == "***"
    assert "password=***" in pc.mensaje_seguro(RuntimeError("conexion fallo password=hunter2 host=x\nsegunda"))
    assert "hunter2" not in pc.mensaje_seguro(RuntimeError("password=hunter2"))


# -----------------------------------------------------------------------------
# URL del rol, archivo de salida y SQL
# -----------------------------------------------------------------------------
def test_construir_url_rol_pooler_y_directo():
    pooler = pc.construir_url_rol("qtpillo_simulador", "cl@ve/rara", via="pooler", ref=REF, pooler_host=POOLER)
    assert pooler == f"postgresql://qtpillo_simulador.{REF}:cl%40ve%2Frara@{POOLER}:5432/postgres?sslmode=require"
    transaccion = pc.construir_url_rol("qtpillo_api", "k", via="pooler", ref=REF, pooler_host=POOLER, puerto=6543)
    assert f"@{POOLER}:6543/" in transaccion
    directo = pc.construir_url_rol("qtpillo_simulador", "k", via="directo", ref=REF)
    assert directo == f"postgresql://qtpillo_simulador:k@db.{REF}.supabase.co:5432/postgres?sslmode=require"
    with pytest.raises(pc.ErrorGuarda):
        pc.construir_url_rol("qtpillo_simulador", "k", via="pooler", ref=REF)
    with pytest.raises(pc.ErrorGuarda):
        pc.construir_url_rol("qtpillo_simulador", "k", via="pooler", ref=REF, pooler_host="evil.example.com")
    with pytest.raises(pc.ErrorGuarda):
        pc.construir_url_rol("qtpillo_simulador", "k", via="pooler", ref=REF, pooler_host=POOLER, puerto=1234)


def test_huella_url_son_8_hex_del_sha256():
    url = "postgresql://u:p@h/db"
    assert pc.huella_url(url) == hashlib.sha256(url.encode()).hexdigest()[:8]


def test_validar_salida_fuera_del_repo_dentro_solo_env_local_ignorado(tmp_path):
    raiz = tmp_path / "repo"
    (raiz / "infra").mkdir(parents=True)
    fuera = tmp_path / "credenciales.env"
    assert pc.validar_salida(fuera, raiz, ignorado=lambda *_: False) == fuera.resolve()
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_salida(raiz / "infra" / "salida.env", raiz, ignorado=lambda *_: True)
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_salida(raiz / ".env.prueba.local", raiz, ignorado=lambda *_: False)
    assert pc.validar_salida(raiz / ".env.prueba.local", raiz, ignorado=lambda *_: True) == (raiz / ".env.prueba.local").resolve()
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_salida(raiz / "infra", raiz, ignorado=lambda *_: True)  # carpeta
    with pytest.raises(pc.ErrorGuarda):
        pc.validar_salida(tmp_path / "no-existe" / "x.env", raiz, ignorado=lambda *_: True)


def test_salida_dentro_del_repositorio_real_se_rechaza_con_git(monkeypatch):
    raiz = pc.raiz_repositorio(Path(pc.__file__).resolve().parent)
    if raiz is None:
        pytest.skip("git no disponible")
    monkeypatch.setattr(pc, "conectar_admin", lambda *_: pytest.fail("no debe conectar"))
    dentro = raiz / "infra" / "supabase-remoto" / "salida-prohibida.env"
    assert pc.main(["--rol", "qtpillo_simulador", "--dry-run", "--salida", str(dentro)], ENTORNO, io.StringIO(), io.StringIO()) == 2
    assert not dentro.exists()
    ignorado = raiz / ".env.prueba-provisionar.local"
    assert pc.ignorado_por_git(ignorado, raiz) is True
    assert pc.main(["--rol", "qtpillo_simulador", "--dry-run", "--salida", str(ignorado)], ENTORNO, io.StringIO(), io.StringIO()) == 0
    assert not ignorado.exists()


def test_escribir_variable_crea_reemplaza_y_conserva_el_resto(tmp_path):
    archivo = tmp_path / "salida.env"
    archivo.write_text("OTRA=1\nexport QTPILLO_SIMULADOR_DB_URL=vieja\nQTPILLO_SIMULADOR_DB_URL=duplicada\nFIN=2\n", encoding="utf-8")
    pc.escribir_variable(archivo, "QTPILLO_SIMULADOR_DB_URL", "postgresql://nueva")
    assert archivo.read_text(encoding="utf-8") == "OTRA=1\nQTPILLO_SIMULADOR_DB_URL=postgresql://nueva\nFIN=2\n"
    pc.escribir_variable(archivo, "SUPABASE_API_DB_URL", "postgresql://api")
    assert archivo.read_text(encoding="utf-8").endswith("FIN=2\nSUPABASE_API_DB_URL=postgresql://api\n")
    nuevo = tmp_path / "nuevo.env"
    pc.escribir_variable(nuevo, "X_Y", "v")
    assert nuevo.read_text(encoding="utf-8") == "X_Y=v\n"
    assert not (tmp_path / "nuevo.env.tmp").exists()
    if os.name != "nt":
        assert oct(nuevo.stat().st_mode & 0o777) == "0o600"
    with pytest.raises(pc.ErrorGuarda):
        pc.escribir_variable(nuevo, "minusculas", "v")
    with pytest.raises(pc.ErrorGuarda):
        pc.escribir_variable(nuevo, "X", "con\nsalto")


def test_sql_alter_role_compone_identificador_y_literal_y_rechaza_texto_plano():
    verificador = pc.construir_verificador_scram("k", salt=bytes(16))
    sentencia = pc.sql_alter_role("qtpillo_simulador", verificador).as_string()
    assert sentencia == f"alter role \"qtpillo_simulador\" with login nobypassrls password '{verificador}'"
    raro = pc.sql_alter_role('rol"raro', verificador).as_string()
    assert raro.startswith('alter role "rol""raro" with login nobypassrls password ')
    with pytest.raises(ValueError):
        pc.sql_alter_role("qtpillo_simulador", "contrasena-en-claro")


# -----------------------------------------------------------------------------
# Flujo completo con conexión simulada
# -----------------------------------------------------------------------------
class _Cursor:
    def __init__(self, fila):
        self._fila = fila

    def fetchone(self):
        return self._fila


class ConexionSimulada:
    """Responde a las consultas del módulo y registra todo el SQL; nunca abre red."""

    def __init__(self, *, tiene_contrasena: bool = False, pg_authid_legible: bool = True, superusuario: bool = False):
        self.tiene_contrasena = tiene_contrasena
        self.pg_authid_legible = pg_authid_legible
        self.superusuario = superusuario
        self.alterado = False
        self.ejecutados: list[str] = []

    def execute(self, consulta, params=None):
        import psycopg

        texto = consulta if isinstance(consulta, str) else consulta.as_string()
        self.ejecutados.append(texto)
        if texto.startswith("alter role"):
            self.alterado = True
            return _Cursor(None)
        if "pg_catalog.pg_roles" in texto:
            return _Cursor((True, False, self.superusuario))
        if "pg_catalog.pg_authid" in texto:
            if not self.pg_authid_legible:
                raise psycopg.errors.InsufficientPrivilege("permission denied for table pg_authid")
            return _Cursor((True, True) if self.alterado else (self.tiene_contrasena, self.tiene_contrasena))
        raise AssertionError(f"consulta inesperada: {texto}")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


def _verificacion_ok(url, rol, comprobaciones):
    return pc.ResultadoVerificacion(True, rol, False, {firma: "ok" for firma, _ in comprobaciones})


def test_estado_rol_lee_pg_roles_y_pg_authid_o_marca_no_legible():
    con = ConexionSimulada(tiene_contrasena=False)
    estado = pc.estado_rol(con, "qtpillo_simulador")
    assert estado == pc.EstadoRol(True, False, False, False, False)
    sin_authid = pc.estado_rol(ConexionSimulada(pg_authid_legible=False), "qtpillo_simulador")
    assert sin_authid.tiene_contrasena is None and sin_authid.verificador_scram is None


def test_flujo_completo_escribe_url_verifica_y_no_imprime_secretos(monkeypatch, tmp_path):
    con = ConexionSimulada(tiene_contrasena=False)
    verificaciones: list[tuple[str, str, tuple]] = []

    def verificar(url, rol, comprobaciones):
        verificaciones.append((url, rol, tuple(comprobaciones)))
        return _verificacion_ok(url, rol, comprobaciones)

    monkeypatch.setattr(pc, "conectar_admin", lambda admin: con)
    monkeypatch.setattr(pc, "verificar_como_rol", verificar)
    salida = tmp_path / "credenciales.env"
    out, err = io.StringIO(), io.StringIO()
    codigo = pc.main(["--rol", "qtpillo_simulador", "--salida", str(salida)], ENTORNO, out, err)
    assert codigo == 0, err.getvalue()

    contenido = salida.read_text(encoding="utf-8")
    assert contenido.startswith("QTPILLO_SIMULADOR_DB_URL=postgresql://qtpillo_simulador." + REF + ":")
    url = contenido.split("=", 1)[1].strip()
    contrasena = url.split(":", 2)[2].split("@", 1)[0]
    assert url.endswith(f"@{POOLER}:5432/postgres?sslmode=require") and len(contrasena) >= 43

    alter = [s for s in con.ejecutados if s.startswith("alter role")]
    assert len(alter) == 1
    assert alter[0].startswith('alter role "qtpillo_simulador" with login nobypassrls password \'SCRAM-SHA-256$4096:')
    verificador = alter[0].split("'")[1]
    assert contrasena not in alter[0]  # la contraseña en claro no viaja al servidor
    partes = pc.descomponer_verificador(verificador)
    assert partes.stored_key == pc.derivar_claves_scram(contrasena, partes.salt, partes.iteraciones).stored_key

    resumen = json.loads(out.getvalue())
    assert resumen == {"rol": "qtpillo_simulador", "via": "pooler", "verificado": True, "huella_url_sha256": pc.huella_url(url)}
    for secreto in (contrasena, verificador, url, CLAVE_ADMIN):
        assert secreto not in out.getvalue() and secreto not in err.getvalue()
    assert verificaciones == [(url, "qtpillo_simulador", pc.COMPROBACIONES_PRIVILEGIOS["qtpillo_simulador"])]
    assert "verificacion como el rol: ok" in err.getvalue()


def test_rol_con_contrasena_exige_rotar_y_no_altera_nada(monkeypatch, tmp_path):
    con = ConexionSimulada(tiene_contrasena=True)
    monkeypatch.setattr(pc, "conectar_admin", lambda admin: con)
    monkeypatch.setattr(pc, "verificar_como_rol", _verificacion_ok)
    salida = tmp_path / "api.env"
    err = io.StringIO()
    assert pc.main(["--rol", "qtpillo_api", "--salida", str(salida)], ENTORNO, io.StringIO(), err) == 2
    assert not any(s.startswith("alter role") for s in con.ejecutados) and not salida.exists()
    assert "--rotar" in err.getvalue()
    out = io.StringIO()
    assert pc.main(["--rol", "qtpillo_api", "--salida", str(salida), "--rotar"], ENTORNO, out, io.StringIO()) == 0
    assert salida.read_text(encoding="utf-8").startswith(f"SUPABASE_API_DB_URL=postgresql://qtpillo_api.{REF}:")
    assert json.loads(out.getvalue())["rol"] == "qtpillo_api"


def test_pg_authid_no_legible_tambien_exige_rotar(monkeypatch, tmp_path):
    monkeypatch.setattr(pc, "conectar_admin", lambda admin: ConexionSimulada(pg_authid_legible=False))
    monkeypatch.setattr(pc, "verificar_como_rol", _verificacion_ok)
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(tmp_path / "s.env")], ENTORNO, io.StringIO(), io.StringIO()) == 2


def test_superusuario_no_se_provisiona(monkeypatch, tmp_path):
    con = ConexionSimulada(superusuario=True)
    monkeypatch.setattr(pc, "conectar_admin", lambda admin: con)
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(tmp_path / "s.env")], ENTORNO, io.StringIO(), io.StringIO()) == 1
    assert not any(s.startswith("alter role") for s in con.ejecutados)


def test_verificacion_fallida_deja_la_url_escrita_y_termina_con_1(monkeypatch, tmp_path):
    monkeypatch.setattr(pc, "conectar_admin", lambda admin: ConexionSimulada())
    monkeypatch.setattr(
        pc, "verificar_como_rol",
        lambda url, rol, c: pc.ResultadoVerificacion(False, rol, False, {"public.tomar_analisis(text)": "execute=true"}),
    )
    salida = tmp_path / "s.env"
    out, err = io.StringIO(), io.StringIO()
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(salida)], ENTORNO, out, err) == 1
    assert salida.exists()
    assert json.loads(out.getvalue())["verificado"] is False
    assert "FALLO" in err.getvalue() and salida.read_text(encoding="utf-8").split("=", 1)[1].strip() not in err.getvalue()


def test_via_directo_y_pooler_host_explicito(monkeypatch, tmp_path):
    monkeypatch.setattr(pc, "conectar_admin", lambda admin: ConexionSimulada())
    monkeypatch.setattr(pc, "verificar_como_rol", _verificacion_ok)
    entorno = {"SUPABASE_PROJECT_REF": REF, "SUPABASE_DB_URL": URL_ADMIN_DIRECTA}
    salida = tmp_path / "s.env"
    assert pc.main(["--rol", "qtpillo_simulador", "--via", "directo", "--salida", str(salida)], entorno, io.StringIO(), io.StringIO()) == 0
    assert f"@db.{REF}.supabase.co:5432/postgres?sslmode=require" in salida.read_text(encoding="utf-8")
    # via pooler con URL admin directa: hace falta el host del pooler
    err = io.StringIO()
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(salida)], entorno, io.StringIO(), err) == 2
    assert "pooler-host" in err.getvalue()
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(salida), "--pooler-host", POOLER, "--puerto", "6543"], entorno, io.StringIO(), io.StringIO()) == 0
    assert f"@{POOLER}:6543/" in salida.read_text(encoding="utf-8")
    assert pc.main(["--rol", "qtpillo_simulador", "--salida", str(salida), "--pooler-host", POOLER, "--puerto", "1234"], entorno, io.StringIO(), io.StringIO()) == 2


def test_sin_salida_fuera_de_dry_run_es_error_de_uso(monkeypatch):
    monkeypatch.setattr(pc, "conectar_admin", lambda *_: pytest.fail("no debe conectar"))
    err = io.StringIO()
    assert pc.main(["--rol", "qtpillo_simulador"], ENTORNO, io.StringIO(), err) == 2
    assert "--salida" in err.getvalue()


def test_dry_run_no_conecta_no_altera_no_escribe_y_no_muestra_secretos(monkeypatch, tmp_path):
    monkeypatch.setattr(pc, "conectar_admin", lambda *_: pytest.fail("no debe conectar"))
    monkeypatch.setattr(pc, "aplicar_verificador", lambda *_: pytest.fail("no debe alterar"))
    salida = tmp_path / "s.env"
    out, err = io.StringIO(), io.StringIO()
    assert pc.main(["--rol", "qtpillo_simulador", "--dry-run", "--salida", str(salida)], ENTORNO, out, err) == 0
    assert not salida.exists()
    plan = json.loads(out.getvalue())
    assert plan["dry_run"] is True and plan["rol"] == "qtpillo_simulador" and plan["via"] == "pooler"
    assert plan["usuario_resultante"] == f"qtpillo_simulador.{REF}" and plan["variable"] == "QTPILLO_SIMULADOR_DB_URL"
    assert plan["admin_host"] == "aws-***.pooler.supabase.com" and plan["sql"].endswith("'<verificador SCRAM-SHA-256>'")
    assert {"funcion": "public.tomar_analisis(text)", "execute_esperado": False} in plan["comprobaciones"]
    texto = out.getvalue() + err.getvalue()
    assert CLAVE_ADMIN not in texto and POOLER not in texto and "SCRAM-SHA-256$4096:" not in texto.replace(plan["verificador_formato"], "")


# -----------------------------------------------------------------------------
# PostgreSQL 17 local: el verificador calculado aquí abre sesión con la contraseña en claro
# -----------------------------------------------------------------------------
def _conexion_local():
    import psycopg

    try:
        return psycopg.connect(ADMIN_LOCAL, autocommit=True, connect_timeout=3, application_name="qtpillo-test-scram")
    except psycopg.OperationalError as exc:
        pytest.skip(f"PostgreSQL local no disponible: {type(exc).__name__}")


def test_scram_en_postgresql_local_rol_temporal():
    from psycopg import sql

    admin = _conexion_local()
    partes_admin = urlsplit(ADMIN_LOCAL)
    host, puerto = partes_admin.hostname or "127.0.0.1", partes_admin.port or 5432
    try:
        admin.execute(sql.SQL("drop role if exists {}").format(sql.Identifier(ROL_PRUEBA)))
        admin.execute(sql.SQL("create role {} login nobypassrls").format(sql.Identifier(ROL_PRUEBA)))
        contrasena = pc.generar_contrasena()
        verificador = pc.construir_verificador_scram(contrasena)

        pc.aplicar_verificador(admin, ROL_PRUEBA, verificador)

        almacenado = admin.execute("select rolpassword from pg_authid where rolname = %s", (ROL_PRUEBA,)).fetchone()[0]
        assert almacenado == verificador, "PostgreSQL debe guardar el verificador tal cual (no re-hashearlo)"
        estado = pc.estado_rol(admin, ROL_PRUEBA)
        assert estado == pc.EstadoRol(True, False, False, True, True)

        url_rol = f"postgresql://{ROL_PRUEBA}:{quote(contrasena, safe='')}@{host}:{puerto}/postgres"
        resultado = pc.verificar_como_rol(url_rol, ROL_PRUEBA)
        assert resultado.ok and resultado.usuario == ROL_PRUEBA and resultado.bypassrls is False, resultado

        url_mala = f"postgresql://{ROL_PRUEBA}:incorrecta@{host}:{puerto}/postgres"
        mala = pc.verificar_como_rol(url_mala, ROL_PRUEBA)
        if mala.ok:
            pytest.skip("pg_hba local no exige contrasena (trust): no se puede probar el rechazo")
        assert mala.error == "OperationalError"

        # Contraste con libpq: sobre el mismo salt e iteraciones, PQencryptPasswordConn deriva las mismas claves.
        de_libpq = admin.pgconn.encrypt_password(contrasena.encode(), ROL_PRUEBA.encode(), b"scram-sha-256").decode()
        partes = pc.descomponer_verificador(de_libpq)
        claves = pc.derivar_claves_scram(contrasena, partes.salt, partes.iteraciones)
        assert (partes.stored_key, partes.server_key) == (claves.stored_key, claves.server_key)

        # has_function_privilege sobre una función inexistente se reporta, no rompe la verificación.
        parcial = pc.verificar_como_rol(url_rol, ROL_PRUEBA, (("public.funcion_que_no_existe(text)", False),))
        assert parcial.privilegios == {"public.funcion_que_no_existe(text)": "no_existe"} and not parcial.ok
    finally:
        admin.execute(sql.SQL("drop role if exists {}").format(sql.Identifier(ROL_PRUEBA)))
        assert admin.execute("select 1 from pg_roles where rolname = %s", (ROL_PRUEBA,)).fetchone() is None
        admin.close()
