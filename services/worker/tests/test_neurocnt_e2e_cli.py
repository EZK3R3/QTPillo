"""Suite del arnés E2E aislado NeuroCNT (CA-neurocnt-e2e).

Sin red, sin base y sin credenciales. Cubre cuatro secciones:

1. Fixture: `preparar` emite el SQL esperado (identidades, reporte, evidencias,
   vehículo, fuente, publicación por RPC y registro) y sube la derivada;
   `verificar_base_limpia` detecta un fixture preexistente sin escribir.
2. Dobles congelados: los payloads pasan `extraer_hechos` y `evaluar_normativo`;
   el resolver con bytes alterados se rechaza antes de devolver hechos.
3. CLI/escenarios/reconstruibilidad: E1, E2 y E3 con repositorio en memoria y los
   dobles congelados; guardas y exits (3 sin opt-in, 2 ante guarda).
4. Escenario 4: muerte y reanudación con reloj controlado y repositorio en memoria.
"""

from __future__ import annotations

import io
import json
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from unittest import mock
from uuid import uuid4

import pytest

from qtpillo_clasificador import componer_caso, componer_solicitud_evaluacion, extraer_hechos
from qtpillo_clasificador import componer_solicitud_visual
from qtpillo_clasificador import evaluar_normativo
from qtpillo_worker import neurocnt_e2e_cli as cli
from qtpillo_worker import neurocnt_e2e_dobles as dobles
from qtpillo_worker import neurocnt_e2e_fixture as fixture
from qtpillo_worker.adaptadores.fuentes.consulta_normativa import ErrorConsultaNormativa
from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
    RepositorioConsultasMemoria,
)
from qtpillo_worker.adaptadores.inferencia.neurocnt_evaluador import (
    CONFIANZA_VERSION_NEUROCNT_EVALUADOR,
    PROMPT_VERSION_NEUROCNT_EVALUADOR,
)
from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import (
    CLAVES_CATALOGO,
    PROMPT_VERSION_NEUROCNT_VLM,
)
from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTMemoria
from qtpillo_worker.orquestacion.neurocnt import PASO_PRINCIPAL

EVIDENCIA = "30000000-0000-4000-8000-000000000001"
MODELO_VLM = "30000000-0000-4000-8000-000000000002"
MODELO_EVALUADOR = "30000000-0000-4000-8000-000000000003"
MODELO_REDACCION = "30000000-0000-4000-8000-000000000004"
FRAGMENTO_TEXTO = dobles.FRAGMENTO_CONGELADO["texto"]


# ---------------------------------------------------------------------------
# 1. Fixture
# ---------------------------------------------------------------------------
class _CursorFalso:
    def __init__(self, responder):
        self.sentencias: list[tuple[str, tuple]] = []
        self._responder = responder
        self._actual: tuple | None = None

    def execute(self, sql: str, params: tuple = ()) -> None:
        self.sentencias.append((sql, params))
        self._actual = self._responder(sql, params)

    def fetchone(self):
        tipo, valor = self._actual or (None, None)
        if tipo == "one":
            return valor
        if tipo == "all":
            return valor[0] if valor else None
        return None

    def fetchall(self):
        tipo, valor = self._actual or (None, None)
        if tipo == "all":
            return list(valor or [])
        if tipo == "one":
            return [] if valor is None else [valor]
        return []

    def close(self) -> None:
        pass

    def __enter__(self) -> "_CursorFalso":
        return self

    def __exit__(self, *_exc: object) -> bool:
        self.close()
        return False


class _ConexionFalsa:
    def __init__(self, responder):
        self.cursor_falso = _CursorFalso(responder)
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1

    def close(self) -> None:
        pass


class _StorageFalso:
    def __init__(self) -> None:
        self.subidas: list[tuple] = []

    def subir_derivada(self, bucket: str, ruta: str, contenido: bytes, mime: str) -> None:
        self.subidas.append((bucket, ruta, contenido, mime))


def _sqls(conexion: _ConexionFalsa) -> str:
    return " ".join(sql.lower() for sql, _ in conexion.cursor_falso.sentencias)


def _responder_fixture(sql: str, params: tuple):
    bajo = sql.lower()
    if "from public.modelos_ia" in bajo:
        return ("all", [(clave, f"id-{clave}") for clave in fixture.CLAVES_MODELOS])
    if "from public.avisos_legales" in bajo:
        return ("one", ("aviso-1", "a" * 64))
    if "from public.infracciones i" in bajo and "infraccion_literales l" in bajo:
        return ("one", (False, True))
    if "from public.infracciones" in bajo:
        return ("one", ("Conducir motocicleta sin observar las siguientes normas",
                        "Ley 769/2002", True, False))
    if "from public.infraccion_literales" in bajo:
        return ("one", ("Usar casco de seguridad", "Res. 3027/2010", True, False))
    return (None, None)


def test_fixture_completo_con_dobles() -> None:
    conexion = _ConexionFalsa(_responder_fixture)
    storage = _StorageFalso()
    datos = fixture.preparar(conexion, storage, fixture.datos_para("feliz"))
    sqls = _sqls(conexion)
    assert "insert into auth.users" in sqls
    assert "insert into public.reportes" in sqls
    assert "insert into public.evidencias" in sqls
    assert "insert into public.vehiculos_reporte" in sqls
    assert "insert into public.fuentes_normativas" in sqls
    assert "publicar_corpus_cnt" in sqls
    assert "request.jwt.claims" in sqls
    assert "set local role qtpillo_worker" in sqls
    assert "registrar_neurocnt" in sqls
    assert storage.subidas == [
        (fixture.BUCKET_DERIVADAS, datos.ruta_derivada, fixture.BINARIO_DERIVADA,
         fixture.MIME_DERIVADA)
    ]
    assert conexion.commits == 1


def test_fixture_publicacion_idempotente_no_republica() -> None:
    def responder(sql: str, params: tuple):
        if "from public.infracciones i" in sql.lower():
            return ("one", (True, True))
        return _responder_fixture(sql, params)

    conexion = _ConexionFalsa(responder)
    fixture.preparar(conexion, _StorageFalso(), fixture.datos_para("feliz"))
    assert "publicar_corpus_cnt" not in _sqls(conexion)


def test_base_sucia_detecta_sin_escribir() -> None:
    conexion = _ConexionFalsa(
        lambda sql, params: ("one", (1,)) if "count(*)" in sql.lower() else (None, None)
    )
    with pytest.raises(fixture.BaseNoLimpia) as excinfo:
        fixture.verificar_base_limpia(conexion, fixture.datos_para("feliz"))
    assert excinfo.value.codigo == "neurocnt_e2e_base_no_limpia"
    sqls = _sqls(conexion)
    assert "insert" not in sqls and "update" not in sqls and "delete" not in sqls


# ---------------------------------------------------------------------------
# 2. Dobles congelados
# ---------------------------------------------------------------------------
def _catalogo_percepcion() -> list[dict]:
    valores = {
        "conductor.casco": ("texto", ["presente", "ausente"]),
        "vehiculo.tipo": ("texto", ["motocicleta", "automovil", "camion", "bus",
                                    "bicicleta", "otro"]),
        "vehiculo.posicion": ("texto", ["calzada", "anden", "cicloruta", "zona_prohibida",
                                        "otro"]),
        "calzada.bloqueada": ("booleano", [True, False]),
        "personas.cantidad": ("numero", None),
    }
    return [
        {"clave": clave, "version": dobles.CATALOGO_VERSION, "tipo_valor": valores[clave][0],
         "valores_permitidos": valores[clave][1], "cardinalidad": "unico",
         "requiere_soporte_visual": True}
        for clave in CLAVES_CATALOGO
    ]


def _solicitud_visual(evidencia_id: str = EVIDENCIA) -> dict:
    return componer_solicitud_visual(
        extraccion_id=str(uuid4()), modelo_id=MODELO_VLM,
        prompt_version=PROMPT_VERSION_NEUROCNT_VLM, catalogo_version=dobles.CATALOGO_VERSION,
        evidencias=[{
            "evidencia_id": evidencia_id, "orden": 1,
            "transformacion_version": "redaccion-egoblur-gen2", "mime_type": "image/jpeg",
            "bytes": len(fixture.BINARIO_DERIVADA), "longitud_px": 1, "altura_px": 1,
        }],
        catalogo=_catalogo_percepcion(),
    )


def test_hechos_congelados_validos_para_el_nucleo() -> None:
    vlm = dobles.VLMCongelado(lambda _e: fixture.BINARIO_DERIVADA, fixture.HUELLA_DERIVADA)
    salida = extraer_hechos(_solicitud_visual(), proveedor=vlm)
    assert len(salida["hechos"]) == 4
    assert vlm.llamadas == 1


def test_vlm_congelado_rechaza_bytes_alterados() -> None:
    llamadas: list[str] = []
    vlm = dobles.VLMCongelado(
        lambda evidencia_id: (llamadas.append(evidencia_id), b"bytes-alterados")[1],
        fixture.HUELLA_DERIVADA,
    )
    with pytest.raises(dobles.ErrorHuellaCongelada):
        vlm.observar(_solicitud_visual())
    assert len(llamadas) == 1


def _hechos_canonicos() -> list[dict]:
    return [
        {**dict(hecho), "hecho_id": str(uuid4())}
        for hecho in dobles.HECHOS_VISUALES_CONGELADOS
    ]


def _caso_y_consultas() -> tuple[dict, list[dict]]:
    caso = componer_caso(
        ejecucion_id=str(uuid4()), hechos=_hechos_canonicos(),
        contexto={"disponible": True, "ciudad_id": "05001",
                  "fecha_hora_local": "2026-09-23T10:00:00.000000-05:00"},
        vehiculo={"vehiculo_id": str(uuid4()), "tipo": "motocicleta",
                  "placa_confianza": 0.9, "digito_restriccion": 3},
        derivadas_procesables=True,
    )
    consulta_id = str(uuid4())
    consultas = [{
        "consulta_id": consulta_id, "fuente_id": str(uuid4()), "estado": "completada",
        "resultados": [{
            "orden": 1, "url_final": dobles.FRAGMENTO_CONGELADO["url"],
            "titulo": dobles.FRAGMENTO_CONGELADO["titulo"],
            "referencia_detectada": dobles.FRAGMENTO_CONGELADO["referencia"],
            "fragmento_snapshot": FRAGMENTO_TEXTO,
            "hash_fragmento": __import__("hashlib").sha256(
                FRAGMENTO_TEXTO.encode("utf-8")).hexdigest(),
            "recuperado_en": "2026-09-23T15:00:00Z", "puntaje_recuperacion": 0.9,
        }],
    }]
    return caso, consultas


def _solicitud_evaluacion(estado: str) -> dict:
    caso, consultas = _caso_y_consultas()
    return componer_solicitud_evaluacion(
        evaluacion_id=str(uuid4()), modelo_id=MODELO_EVALUADOR,
        prompt_version=PROMPT_VERSION_NEUROCNT_EVALUADOR,
        catalogo_version=dobles.CATALOGO_VERSION,
        confianza_version=CONFIANZA_VERSION_NEUROCNT_EVALUADOR, caso=caso,
        consultas=consultas,
        catalogo_habilitado=[{"codigo": "C.24", "literal": None},
                             {"codigo": "C.24", "literal": "e"}],
    )


def test_evaluador_congelado_con_candidata_valido_para_el_nucleo() -> None:
    depurado = evaluar_normativo(
        _solicitud_evaluacion("con_candidatas"),
        proveedor=dobles.EvaluadorCongelado("con_candidatas"),
    )
    assert depurado.resultado["estado"] == "con_candidatas"
    assert depurado.rechazos == ()
    assert len(depurado.resultado["candidatas"]) == 1


def test_evaluador_congelado_sin_coincidencias_valido_para_el_nucleo() -> None:
    depurado = evaluar_normativo(
        _solicitud_evaluacion("sin_coincidencias"),
        proveedor=dobles.EvaluadorCongelado("sin_coincidencias"),
    )
    assert depurado.resultado["estado"] == "sin_coincidencias"
    assert depurado.resultado["candidatas"] == []
    assert depurado.rechazos == ()


def test_fuente_congelada_cierra_consulta_por_repositorio() -> None:
    repositorio = RepositorioConsultasMemoria()
    solicitud = {
        "ejecucion_id": str(uuid4()), "fuente_id": str(uuid4()), "hechos": [],
        "jurisdiccion": None, "fecha": None, "codigos_habilitados": ["C.24"],
    }
    resultado = dobles.FuenteCongelada(repositorio).consultar(solicitud)
    consulta = resultado["consultas"][0]
    assert consulta["estado"] == "completada"
    assert len(consulta["resultados"]) == 1
    assert repositorio.consultas[consulta["consulta_id"]]["estado"] == "completada"


def test_fuente_caida_falla_transitoria_y_deja_consulta_abierta() -> None:
    repositorio = RepositorioConsultasMemoria()
    solicitud = {
        "ejecucion_id": str(uuid4()), "fuente_id": str(uuid4()), "hechos": [],
        "jurisdiccion": None, "fecha": None, "codigos_habilitados": ["C.24"],
    }
    with pytest.raises(ErrorConsultaNormativa) as excinfo:
        dobles.FuenteCaida(repositorio).consultar(solicitud)
    assert excinfo.value.codigo == "conectividad"
    assert excinfo.value.reintentable is True
    assert len(repositorio.consultas) == 1


# ---------------------------------------------------------------------------
# 3. CLI / escenarios / reconstruibilidad
# ---------------------------------------------------------------------------
def _sembrar_memoria(
    escenario: str, repo: RepositorioNeuroCNTMemoria | None = None, *,
    registrar: bool = True,
) -> tuple[RepositorioNeuroCNTMemoria, fixture.DatosE2E]:
    repo = repo or RepositorioNeuroCNTMemoria()
    repo.sembrar_modelo(
        fixture.CLAVE_MODELO_VLM, tipo="vlm", prompt_version=PROMPT_VERSION_NEUROCNT_VLM)
    repo.sembrar_modelo(
        fixture.CLAVE_MODELO_EVALUADOR, tipo="llm",
        prompt_version=PROMPT_VERSION_NEUROCNT_EVALUADOR)
    repo.sembrar_catalogo_percepcion(_catalogo_percepcion())
    repo.sembrar_catalogo_habilitado(
        [{"codigo": "C.24", "literal": None}, {"codigo": "C.24", "literal": "e"}])
    datos = fixture.datos_para(escenario)
    repo.sembrar_fuentes([{
        "id": datos.fuente_id, "dominio": fixture.FUENTE_DOMINIO,
        "url_base": fixture.FUENTE_URL_BASE, "activa": True, "verificada": True,
        "simulada": True, "jurisdiccion": None,
        "referencia_oficial": fixture.FUENTE_REFERENCIA,
    }])
    repo.sembrar_evidencias([{
        "evidencia_id": datos.evidencia_redactada_id, "reporte_id": datos.reporte_id,
        "tipo": "redactada", "orden": 1, "mime": "image/jpeg",
        "bytes": len(fixture.BINARIO_DERIVADA), "ancho_px": 1, "alto_px": 1,
        "bucket": fixture.BUCKET_DERIVADAS, "ruta_storage": datos.ruta_derivada,
        "transformacion_version": fixture.CLAVE_MODELO_REDACCION, "purgado_en": None,
        "integridad_verificada_en": "2026-09-23T00:00:00Z", "modelo_id": MODELO_REDACCION,
    }])
    repo.sembrar_vehiculo({
        "vehiculo_id": datos.vehiculo_id, "tipo": fixture.VEHICULO_TIPO,
        "placa_confianza": fixture.VEHICULO_PLACA_CONFIANZA, "digito_restriccion": 3,
    })
    repo.sembrar_contexto({
        "disponible": True, "ciudad_id": "05001",
        "fecha_hora_local": "2026-09-23T10:00:00.000000-05:00",
    })
    if registrar:
        repo.registrar(
            analisis_id=datos.analisis_id, reporte_id=datos.reporte_id,
            idempotency_key=datos.clave_ejecucion, max_intentos=3)
    return repo, datos


class _ConsultaMemoria:
    """Doble de la fuente normativa que persiste la consulta en el repositorio NeuroCNT en memoria."""

    def __init__(self, repo: RepositorioNeuroCNTMemoria, *, caida: bool = False,
                 estado: str = "completada") -> None:
        self._repo = repo
        self._caida = caida
        self._estado = estado

    def consultar(self, solicitud: dict) -> dict:
        ejecucion_id = str(solicitud["ejecucion_id"])
        fuente_id = str(solicitud["fuente_id"])
        if self._caida:
            self._repo.sembrar_consulta(
                ejecucion_id=ejecucion_id, fuente_id=fuente_id, estado="en_proceso")
            raise ErrorConsultaNormativa("conectividad", "red", True)
        resultados = []
        if self._estado == "completada":
            resultados = [{
                "orden": 1, "url_final": dobles.FRAGMENTO_CONGELADO["url"],
                "titulo": dobles.FRAGMENTO_CONGELADO["titulo"],
                "referencia_detectada": dobles.FRAGMENTO_CONGELADO["referencia"],
                "fragmento_snapshot": FRAGMENTO_TEXTO,
                "hash_fragmento": __import__("hashlib").sha256(
                    FRAGMENTO_TEXTO.encode("utf-8")).hexdigest(),
                "recuperado_en": "2026-09-23T15:00:00Z", "puntaje_recuperacion": 0.9,
            }]
        consulta_id = self._repo.sembrar_consulta(
            ejecucion_id=ejecucion_id, fuente_id=fuente_id, estado=self._estado,
            resultados=resultados)
        return {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{
                "consulta_id": consulta_id, "fuente_id": fuente_id,
                "estado": self._estado, "resultados": resultados,
            }],
        }


def _vlm_congelado() -> dobles.VLMCongelado:
    return dobles.VLMCongelado(lambda _e: fixture.BINARIO_DERIVADA, fixture.HUELLA_DERIVADA)


def test_escenario_feliz_completada_con_candidata() -> None:
    repo, _datos = _sembrar_memoria("feliz")
    vlm = _vlm_congelado()
    evaluador = dobles.EvaluadorCongelado("con_candidatas")
    resultado = cli._procesar(
        repo, vlm, evaluador, lambda _token: _ConsultaMemoria(repo),
    )
    assert resultado.accion == "completada"
    assert resultado.omisiones == ()
    assert len(repo.clasificaciones) == 1
    assert vlm.llamadas == 1 and evaluador.llamadas == 1


def test_escenario_vacio_valido_sin_candidatas() -> None:
    repo, _datos = _sembrar_memoria("vacio")
    vlm = _vlm_congelado()
    evaluador = dobles.EvaluadorCongelado("sin_coincidencias")
    resultado = cli._procesar(
        repo, vlm, evaluador, lambda _token: _ConsultaMemoria(repo),
    )
    assert resultado.accion == "completada"
    assert repo.clasificaciones == []
    evaluacion = next(iter(repo.evaluaciones.values()))
    assert evaluacion["estado"] == "sin_coincidencias"
    assert evaluacion["respuesta_canonica"]["candidatas"] == []


def test_escenario_fuente_caida_fallida_reintentable() -> None:
    repo, _datos = _sembrar_memoria("fuente_caida")
    vlm = _vlm_congelado()
    evaluador = dobles.EvaluadorCongelado("con_candidatas")
    resultado = cli._procesar(
        repo, vlm, evaluador, lambda _token: _ConsultaMemoria(repo, caida=True),
    )
    assert resultado.accion == "fallida_reintentable"
    assert resultado.codigo == "conectividad"
    assert evaluador.llamadas == 0
    assert repo.ejecuciones[resultado.ejecucion_id]["estado"] == "fallida_reintentable"


def _correr_main(env: dict[str, str]) -> tuple[int, dict]:
    buffer = io.StringIO()
    with mock.patch.dict("os.environ", env, clear=True), redirect_stdout(buffer):
        codigo = cli.main([])
    return codigo, json.loads(buffer.getvalue())


_ENTORNO_VALIDO = {
    "NEUROCNT_E2E": "1",
    "QTPILLO_ENTORNO": "desarrollo",
    "QTPILLO_DATABASE_URL": "postgresql://postgres:x@127.0.0.1:54322/postgres",
    "SUPABASE_URL": "http://127.0.0.1:54321",
    "SUPABASE_SERVICE_ROLE_KEY": "k",
}


def test_cli_sin_opt_in_sale_3_sin_cargar_configuracion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NEUROCNT_E2E", raising=False)
    monkeypatch.setattr(
        cli, "_cargar_entorno",
        lambda *a, **k: (_ for _ in ()).throw(AssertionError("no debe cargar entorno")))
    codigo, salida = _correr_main({})
    assert codigo == 3
    assert salida["codigo"] == "neurocnt_e2e_no_habilitada"


def test_cli_entorno_produccion_sale_2() -> None:
    env = {**_ENTORNO_VALIDO, "QTPILLO_ENTORNO": "produccion"}
    codigo, salida = _correr_main(env)
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_e2e_entorno_invalido"


def test_cli_destino_remoto_sale_2() -> None:
    env = {**_ENTORNO_VALIDO,
           "QTPILLO_DATABASE_URL": "postgresql://postgres:x@db.example.com:5432/postgres"}
    codigo, salida = _correr_main(env)
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_e2e_destino_no_local"


def test_cli_sin_configuracion_sale_2() -> None:
    codigo, salida = _correr_main(
        {"NEUROCNT_E2E": "1", "QTPILLO_ENTORNO": "desarrollo"})
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_e2e_configuracion_invalida"


def test_cli_base_sucia_sale_2(monkeypatch: pytest.MonkeyPatch) -> None:
    conexion = _ConexionFalsa(
        lambda sql, params: ("one", (1,)) if "count(*)" in sql.lower() else (None, None)
    )
    monkeypatch.setattr(cli, "_conectar_admin", lambda _url: conexion)
    codigo, salida = _correr_main(_ENTORNO_VALIDO)
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_e2e_base_no_limpia"


# ---------------------------------------------------------------------------
# 4. Escenario 4: muerte y reanudación (memoria con reloj controlado)
# ---------------------------------------------------------------------------
def test_muerte_y_reanudacion_memoria() -> None:
    ahora = {"t": datetime.now(timezone.utc)}
    repo = RepositorioNeuroCNTMemoria(lease_s=600, ahora=lambda: ahora["t"])
    _, datos = _sembrar_memoria("muerte", repo, registrar=False)

    ejecucion_id = repo.registrar(
        analisis_id=datos.analisis_id, reporte_id=datos.reporte_id,
        idempotency_key=datos.clave_ejecucion, max_intentos=3)
    trabajo = repo.tomar("e2e-a")
    assert trabajo is not None and trabajo["intento"] == 1
    token = trabajo["token"]
    extraccion_id = str(uuid4())
    modelo_vlm = repo.modelos[fixture.CLAVE_MODELO_VLM]["id"]
    repo.abrir_extraccion(
        extraccion_id=extraccion_id, ejecucion_id=ejecucion_id, token=token,
        modelo_id=modelo_vlm, prompt_version=PROMPT_VERSION_NEUROCNT_VLM,
        schema_version="neurocnt_hechos_visuales.v1",
        entrada_canonica={"evidencias": [], "catalogo": []})
    repo.cerrar_extraccion(
        extraccion_id=extraccion_id, token=token, estado="valida",
        respuesta_canonica={"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []},
        evidencias=[(datos.evidencia_redactada_id, 1)],
        hechos=[dict(hecho) for hecho in dobles.HECHOS_VISUALES_CONGELADOS])
    repo.consultas["consulta-a"] = {
        "id": "consulta-a", "ejecucion_id": ejecucion_id, "fuente_id": datos.fuente_id,
        "paso_clave": PASO_PRINCIPAL, "estado": "en_proceso", "error_codigo": None,
        "resultados": [], "creado_en": ahora["t"], "finalizado_en": None,
    }
    ahora["t"] = ahora["t"] + timedelta(minutes=20)

    vlm = _vlm_congelado()
    evaluador = dobles.EvaluadorCongelado("con_candidatas")
    resultado = cli._procesar(
        repo, vlm, evaluador, lambda _token: _ConsultaMemoria(repo),
    )
    assert resultado.accion == "completada"
    assert resultado.intentos == 2
    assert vlm.llamadas == 0, "la extracción válida se reutiliza sin repetir"
    assert len(repo.extracciones) == 1
    assert len(repo.clasificaciones) == 1
    consultas = sorted(repo.consultas.values(), key=lambda c: (c["creado_en"], c["id"]))
    assert [c["estado"] for c in consultas] == ["fallida", "completada"]
    assert consultas[0]["error_codigo"] == "lease_expirado"
    assert repo.ejecuciones[ejecucion_id]["estado"] == "completada"
