"""Pruebas de infra/cloudflare-r2/configurar_r2.py (RD-11).

Sin red: la API REST de Cloudflare se sustituye con ``httpx.MockTransport``. El servidor falso guarda el bucket como
lo hace R2 (el PUT del ciclo de vida reemplaza todas las reglas; un bucket nuevo trae la regla por defecto de
multiparte a 7 días; sin CORS responde 404 con el código 10059). El estado de partida «configurado por el MCP» es el
que dejó el orquestador el 2026-10-01 (engram ``qtpillo/infra/cloudflare-r2-estado``), con ``imagenes-395d``
donde el contrato ``caso_entrenamiento.v1`` publica las fotos bajo ``fotos/``.
"""
from __future__ import annotations

import copy
import datetime as dt
import io
import json
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import configurar_r2 as cr  # noqa: E402

RAIZ = Path(__file__).resolve().parents[3]
CUENTA = "d5f83dc75ccae7b62e94b7f9311641fe"
OTRA_CUENTA = "0123456789abcdef0123456789abcdef"
BUCKET = "qtpillo-dataset"
TOKEN = "cf-token-de-prueba-7f3a-que-nunca-debe-salir"
FECHA = dt.datetime(2026, 10, 1, 12, 0, 0, tzinfo=dt.UTC)
ENTORNO = {"CLOUDFLARE_API_TOKEN": TOKEN, "CLOUDFLARE_ACCOUNT_ID": CUENTA, "R2_BUCKET": BUCKET}

# Como las devuelve el GET con el estado deseado: el remoto omite el prefijo vacío de la regla multiparte.
REGLAS_REMOTAS = [
    {"id": "casos-395d", "enabled": True, "conditions": {"prefix": "casos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 34128000}}},
    {"id": "fotos-395d", "enabled": True, "conditions": {"prefix": "fotos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 34128000}}},
    {"id": "manifiestos-395d", "enabled": True, "conditions": {"prefix": "manifiestos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 34128000}}},
    {"id": "comprobaciones-1d", "enabled": True, "conditions": {"prefix": "comprobaciones/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 86400}}},
    {"id": "multipart-1d", "enabled": True, "conditions": {},
     "abortMultipartUploadsTransition": {"condition": {"type": "Age", "maxAge": 86400}}, "storageClassTransitions": []},
]
REGLA_POR_DEFECTO = {"id": "Default Multipart Abort Rule", "enabled": True, "conditions": {"prefix": ""},
                     "abortMultipartUploadsTransition": {"condition": {"type": "Age", "maxAge": 604800}}}


class ServidorCloudflare:
    def __init__(self, *, existe: bool = True, reglas=None, r2_dev: bool = False, cors=None, dominios=None,
                 ubicacion: str = "ENAM", ignorar_put_reglas: bool = False, fallo: int | None = None) -> None:
        self.bucket = ({"name": BUCKET, "creation_date": "2026-10-01T11:46:56Z", "location": ubicacion,
                        "storage_class": "Standard", "jurisdiction": "default"} if existe else None)
        self.reglas = copy.deepcopy(REGLAS_REMOTAS if reglas is None else reglas)
        self.r2_dev = r2_dev
        self.cors = list(cors or [])
        self.dominios = list(dominios or [])
        self.ignorar_put_reglas = ignorar_put_reglas
        self.fallo = fallo
        self.peticiones: list[tuple[str, str, dict | None]] = []

    def transporte(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._atender)

    @property
    def escrituras(self) -> list[tuple[str, str]]:
        return [(m, r) for m, r, _ in self.peticiones if m != "GET"]

    @staticmethod
    def _ok(resultado, estado: int = 200) -> httpx.Response:
        return httpx.Response(estado, json={"success": True, "errors": [], "messages": [], "result": resultado})

    @staticmethod
    def _error(estado: int, codigo: int, mensaje: str) -> httpx.Response:
        return httpx.Response(estado, json={"success": False, "errors": [{"code": codigo, "message": mensaje}],
                                            "messages": [], "result": None})

    def _atender(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.cloudflare.com"
        assert request.headers["authorization"] == f"Bearer {TOKEN}"
        ruta = request.url.path.removeprefix("/client/v4")
        cuerpo = json.loads(request.content) if request.content else None
        self.peticiones.append((request.method, ruta, cuerpo))
        if self.fallo:
            return self._error(self.fallo, 10000, f"Authentication error for {TOKEN}")
        base = f"/accounts/{CUENTA}/r2/buckets"
        if request.method == "POST" and ruta == base:
            assert cuerpo == {"name": BUCKET, "locationHint": "enam", "storageClass": "Standard"}
            self.bucket = {"name": BUCKET, "location": "ENAM", "storage_class": "Standard", "jurisdiction": "default"}
            self.reglas = [copy.deepcopy(REGLA_POR_DEFECTO)]
            return self._ok(self.bucket)
        if not ruta.startswith(f"{base}/{BUCKET}"):
            return self._error(404, 10006, "The specified bucket does not exist.")
        sufijo = ruta.removeprefix(f"{base}/{BUCKET}")
        if self.bucket is None:
            return self._error(404, 10006, "The specified bucket does not exist.")
        if sufijo == "" and request.method == "GET":
            return self._ok(self.bucket)
        if sufijo == "/lifecycle":
            if request.method == "GET":
                return self._ok({"rules": copy.deepcopy(self.reglas)})
            if not self.ignorar_put_reglas:
                self.reglas = copy.deepcopy(cuerpo["rules"])
            return self._ok({})
        if sufijo == "/domains/managed":
            if request.method == "GET":
                return self._ok({"bucketId": "4f645c5987dd43ba8ed7ad999aa24410",
                                 "domain": "pub-4f645c5987dd43ba8ed7ad999aa24410.r2.dev", "enabled": self.r2_dev})
            self.r2_dev = bool(cuerpo["enabled"])
            return self._ok({"enabled": self.r2_dev})
        if sufijo == "/domains/custom":
            return self._ok({"domains": [{"domain": d, "enabled": True} for d in self.dominios]})
        if sufijo == "/cors":
            if request.method == "DELETE":
                self.cors = []
                return self._ok({})
            if not self.cors:
                return self._error(404, 10059, "The CORS configuration does not exist.")
            return self._ok({"rules": self.cors})
        return self._error(405, 10000, "no implementado")


def correr(argv, servidor: ServidorCloudflare | None = None, entorno=None, **opciones):
    salida, errores = io.StringIO(), io.StringIO()
    codigo = cr.main(argv, ENTORNO if entorno is None else entorno, salida, errores,
                     transporte=servidor.transporte() if servidor else None, raiz=RAIZ, reloj=lambda: FECHA,
                     **opciones)
    return codigo, salida.getvalue(), errores.getvalue()


def _sin_token(*textos: str) -> None:
    for texto in textos:
        assert TOKEN not in texto


def test_reglas_deseadas_son_las_del_mcp():
    assert [(r["id"], r["conditions"]["prefix"]) for r in cr.REGLAS_DESEADAS] == [
        ("casos-395d", "casos/"), ("fotos-395d", "fotos/"), ("manifiestos-395d", "manifiestos/"),
        ("comprobaciones-1d", "comprobaciones/"), ("multipart-1d", "")]
    assert cr.SEGUNDOS_395_DIAS == 34128000 and cr.SEGUNDOS_1_DIA == 86400
    assert cr.reglas_iguales(REGLAS_REMOTAS)
    assert not cr.reglas_iguales([*REGLAS_REMOTAS, REGLA_POR_DEFECTO])
    otra = copy.deepcopy(REGLAS_REMOTAS)
    otra[0]["deleteObjectsTransition"]["condition"]["maxAge"] = 86400
    assert not cr.reglas_iguales(otra)


@pytest.mark.parametrize("modo", [["--dry-run"], []])
def test_bucket_en_el_estado_deseado_no_propone_cambios(modo, tmp_path):
    servidor = ServidorCloudflare()
    codigo, salida, errores = correr([*modo, "--respaldo", str(tmp_path)], servidor) if not modo else correr(modo, servidor)
    assert codigo == 0, errores
    assert servidor.escrituras == [] and "sin cambios" in errores
    resumen = json.loads(salida)
    assert resumen["cambios"] == [] and resumen["derivas"] == [] and resumen["respaldo"] is None
    assert list(tmp_path.iterdir()) == []
    _sin_token(salida, errores)


def test_bucket_inexistente_se_crea_con_su_ciclo_de_vida_y_sin_r2_dev(tmp_path):
    servidor = ServidorCloudflare(existe=False)
    codigo, _, errores = correr(["--dry-run"], servidor)
    assert codigo == 0 and servidor.escrituras == [] and "no existe -> crear" in errores
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0, errores
    base = f"/accounts/{CUENTA}/r2/buckets"
    assert servidor.escrituras == [("POST", base), ("PUT", f"{base}/{BUCKET}/lifecycle"),
                                   ("PUT", f"{base}/{BUCKET}/domains/managed")]
    assert cr.reglas_iguales(servidor.reglas) and servidor.r2_dev is False
    resumen = json.loads(salida)
    assert resumen["aplicados"] == ["bucket", "ciclo_de_vida", "dominio_r2_dev"]
    respaldo = Path(resumen["respaldo"])
    assert respaldo.parent == tmp_path and TOKEN not in respaldo.read_text(encoding="utf-8")
    assert correr(["--dry-run"], servidor)[0] == 0 and "sin cambios" in correr(["--dry-run"], servidor)[2]


def test_corrige_ciclo_de_vida_r2_dev_y_cors_y_la_segunda_corrida_no_cambia_nada(tmp_path):
    servidor = ServidorCloudflare(reglas=[REGLA_POR_DEFECTO], r2_dev=True, cors=[{"allowed": {"origins": ["*"]}}])
    codigo, salida, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0, errores
    assert [m for m, _ in servidor.escrituras] == ["PUT", "PUT", "DELETE"]
    puesto = next(cuerpo for metodo, ruta, cuerpo in servidor.peticiones if metodo == "PUT" and ruta.endswith("/lifecycle"))
    assert puesto == {"rules": [dict(r) for r in cr.REGLAS_DESEADAS]}  # reemplaza todas, sin la de 7 días
    assert servidor.r2_dev is False and servidor.cors == []
    previo = json.loads(Path(json.loads(salida)["respaldo"]).read_text(encoding="utf-8"))
    assert previo["estado"]["dominio_r2_dev_activo"] is True and previo["estado"]["ciclo_de_vida"] == [REGLA_POR_DEFECTO]
    escrituras = len(servidor.escrituras)
    codigo, _, errores = correr([], servidor)
    assert codigo == 0 and len(servidor.escrituras) == escrituras and "sin cambios" in errores


def test_deriva_no_corregible_se_informa_y_sale_uno_sin_tocar_nada():
    servidor = ServidorCloudflare(ubicacion="WEUR", dominios=["datos.qtpillo.com"])
    codigo, salida, errores = correr(["--dry-run"], servidor)
    assert codigo == 0 and len(json.loads(salida)["derivas"]) == 2
    codigo, _, errores = correr([], servidor)
    assert codigo == 1 and "deriva" in errores and servidor.escrituras == []


def test_el_remoto_que_no_refleja_el_cambio_detiene_con_uno(tmp_path):
    servidor = ServidorCloudflare(reglas=[REGLA_POR_DEFECTO], ignorar_put_reglas=True)
    codigo, _, errores = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 1 and "no refleja ciclo_de_vida" in errores


def test_error_de_la_api_sale_uno_sin_el_token():
    servidor = ServidorCloudflare(fallo=403)
    codigo, salida, errores = correr(["--dry-run"], servidor)
    assert codigo == 1 and "403" in errores
    _sin_token(salida, errores)


def test_redireccion_no_admitida():
    def atender(_request):
        return httpx.Response(302, headers={"location": "https://otro.example.com/"})

    salida, errores = io.StringIO(), io.StringIO()
    codigo = cr.main(["--dry-run"], ENTORNO, salida, errores, transporte=httpx.MockTransport(atender), raiz=RAIZ)
    assert codigo == 1 and "redirección" in errores.getvalue()


def test_404_del_bucket_con_otro_codigo_es_fallo():
    def atender(_request):
        return httpx.Response(404, json={"success": False, "errors": [{"code": 7003, "message": "No route"}]})

    salida, errores = io.StringIO(), io.StringIO()
    codigo = cr.main(["--dry-run"], ENTORNO, salida, errores, transporte=httpx.MockTransport(atender), raiz=RAIZ)
    assert codigo == 1 and "inesperado" in errores.getvalue()


@pytest.mark.parametrize("entorno, mensaje", [
    ({**ENTORNO, "CLOUDFLARE_API_TOKEN": ""}, "CLOUDFLARE_API_TOKEN"),
    ({k: v for k, v in ENTORNO.items() if k != "R2_BUCKET"}, "R2_BUCKET"),
    ({**ENTORNO, "CLOUDFLARE_ACCOUNT_ID": OTRA_CUENTA}, "cuentas permitidas"),
    ({**ENTORNO, "CLOUDFLARE_ACCOUNT_ID": "no-es-cuenta"}, "32 caracteres"),
    ({**ENTORNO, "R2_BUCKET": "Bucket_Mal"}, "R2_BUCKET"),
    ({**ENTORNO, "R2_LOCATION_HINT": "marte"}, "R2_LOCATION_HINT"),
    ({**ENTORNO, "QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS": "x"}, "QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS"),
    ({**ENTORNO, "CLOUDFLARE_API_TOKEN": "a\nb"}, "saltos de línea"),
])
def test_guardas_de_entorno_salen_dos_sin_red(entorno, mensaje):
    servidor = ServidorCloudflare()
    codigo, salida, errores = correr(["--dry-run"], servidor, entorno)
    assert codigo == 2 and mensaje in errores and servidor.peticiones == []
    _sin_token(salida, errores)


def test_otra_cuenta_se_admite_solo_si_esta_permitida():
    entorno = {**ENTORNO, "CLOUDFLARE_ACCOUNT_ID": OTRA_CUENTA, "QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS": OTRA_CUENTA}
    assert cr.leer_entorno(entorno).cuenta == OTRA_CUENTA


def test_respaldo_dentro_del_repositorio_o_existente_es_guarda(tmp_path):
    servidor = ServidorCloudflare(r2_dev=True)
    codigo, _, errores = correr(["--respaldo", str(RAIZ / "infra")], servidor)
    assert codigo == 2 and "repositorio" in errores and servidor.peticiones == []
    existente = tmp_path / "ya.json"
    existente.write_text("{}", encoding="utf-8")
    codigo, _, errores = correr(["--respaldo", str(existente)], servidor)
    assert codigo == 2 and "ya existe" in errores


def test_comprobar_s3_delega_en_el_exportador_y_se_usa_sola():
    recibido = {}

    def comprobar(entorno):
        recibido.update(entorno)
        return 0

    codigo, _, errores = correr(["--comprobar-s3"], entorno={"R2_ACCESS_KEY_ID": "id"}, comprobar_s3=comprobar)
    assert codigo == 0 and recibido == {"R2_ACCESS_KEY_ID": "id"} and "exportar_dataset_cli --comprobar" in errores
    assert correr(["--comprobar-s3"], comprobar_s3=lambda _e: 1)[0] == 1
    assert correr(["--comprobar-s3", "--dry-run"], comprobar_s3=comprobar)[0] == 2


def test_nada_muestra_el_token():
    entorno = cr.leer_entorno(ENTORNO)
    assert TOKEN not in repr(entorno) + str(entorno.token) + f"{entorno.token}"
    assert TOKEN not in repr(cr.ClienteCloudflare(entorno, ServidorCloudflare().transporte()))
    assert cr.redactar(f"fallo con {TOKEN}\nsegunda", [entorno.token]) == "fallo con ***"


def test_ayuda_y_argumento_desconocido():
    assert correr(["--help"])[0] == 0
    assert correr(["--desconocido"])[0] == 2


def test_bucket_del_mcp_con_imagenes_395d_propone_solo_el_ciclo_de_vida(tmp_path):
    reglas = copy.deepcopy(REGLAS_REMOTAS)
    reglas[1] = {"id": "imagenes-395d", "enabled": True, "conditions": {"prefix": "imagenes/"},
                 "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 34128000}}}
    servidor = ServidorCloudflare(reglas=reglas)
    codigo, salida, errores = correr(["--dry-run"], servidor)
    assert codigo == 0 and json.loads(salida)["cambios"] == ["ciclo_de_vida"] and servidor.escrituras == []
    assert "imagenes-395d" in errores
    codigo, salida, _ = correr(["--respaldo", str(tmp_path)], servidor)
    assert codigo == 0 and json.loads(salida)["aplicados"] == ["ciclo_de_vida"]
    assert [r["id"] for r in servidor.reglas] == [r["id"] for r in cr.REGLAS_DESEADAS]
