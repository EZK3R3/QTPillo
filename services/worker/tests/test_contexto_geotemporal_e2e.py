from datetime import datetime, timezone
import time
from types import SimpleNamespace

from qtpillo_worker.contexto import validar_contexto
from qtpillo_worker.orquestacion.analisis import procesar_corrida
from qtpillo_worker.orquestacion.contexto import CoordinadorContexto
from qtpillo_worker.adaptadores.fuentes.open_meteo import OpenMeteoClient
from qtpillo_worker.adaptadores.fuentes.overpass import OverpassClient


def test_reporte_con_tres_evidencias_reutiliza_contexto_degradado():
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    clima = {"weather_code": 2, "cloud_cover": 20, "precipitation": 0, "rain": 0, "snowfall": 0}
    osm = {"direccion_aproximada": "Carrera 43A", "barrio": None, "comuna": None,
           "osm_tags": {"name": "Carrera 43A", "highway": "tertiary"}}
    datos = {
        "latitud": 6.25, "longitud": -75.56, "precision_gps_m": 10,
        "capturado_en": objetivo, "recibido_en": objetivo,
        "timezone": "America/Bogota", "ciudad_id": "05001",
        "calendario": [],
    }
    contexto = CoordinadorContexto(
        open_meteo=object(), overpass=object(), entorno="desarrollo",
        reloj=lambda: objetivo, fixtures={"open_meteo": clima, "osm_overpass": osm},
    ).preparar(datos)

    validar_contexto(contexto)
    contextos_por_evidencia = {f"e{i}": contexto for i in range(1, 4)}
    assert contextos_por_evidencia["e1"] == contextos_por_evidencia["e2"] == contextos_por_evidencia["e3"]
    assert contexto["hora_local"] == "12:00:00"
    assert contexto["es_dia_habil"] is True
    assert contexto["es_festivo"] is False
    assert contexto["mapillary"] is None
    assert contexto["fuentes_disponibles"] == 4


def test_presupuesto_global_descarta_resultados_tardios():
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    eventos = []

    class ProveedorLento:
        def consultar(self, *_args):
            time.sleep(0.03)
            from qtpillo_worker.adaptadores.fuentes.geotemporal import procedencia
            return None, procedencia("x", "test", "no_disponible", "timeout", intentos=1)

    contexto = CoordinadorContexto(
        open_meteo=ProveedorLento(), overpass=ProveedorLento(), reloj=lambda: objetivo,
        monotonic=time.monotonic, presupuesto_global_ms=1,
        log=eventos.append,
    ).preparar({
        "latitud": 6.25, "longitud": -75.56, "precision_gps_m": 10,
        "capturado_en": objetivo, "recibido_en": objetivo, "timezone": "America/Bogota",
    })
    assert {f["causa"] for f in contexto["fuentes"] if f["nombre"] in {"open_meteo", "osm_overpass"}} == {"presupuesto_agotado"}
    assert eventos[-1]["metricas"]["presupuesto_agotado"] == 1


def _contexto_e2e(objetivo):
    return CoordinadorContexto(
        open_meteo=object(), overpass=object(), entorno="desarrollo",
        reloj=lambda: objetivo,
        fixtures={
            "open_meteo": {"weather_code": 2, "cloud_cover": 20, "precipitation": 0, "rain": 0, "snowfall": 0},
            "osm_overpass": {"direccion_aproximada": "Carrera 43A", "barrio": None, "comuna": None, "osm_tags": {"name": "Carrera 43A", "highway": "tertiary"}},
        },
    ).preparar({
        "latitud": 6.25, "longitud": -75.56, "precision_gps_m": 10,
        "capturado_en": objetivo, "recibido_en": objetivo,
        "timezone": "America/Bogota", "ciudad_id": "05001", "calendario": [],
    })


def test_corrida_vertical_persistencia_score_y_completar_comparten_un_contexto():
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    contexto = _contexto_e2e(objetivo)
    eventos = []
    contextos = []
    trabajo = {
        "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "perfil_ejecucion_id": "perfil-contexto-geotemporal",
        "evidencia_ids": ["e1", "e2", "e3"],
    }
    declaracion_contexto = SimpleNamespace(
        productor_id="contexto_geotemporal_reporte",
        modelo_id="contexto-geotemporal-reporte",
    )
    perfil = SimpleNamespace(
        umbrales={}, modelos_por_etapa={}, productores_por_etapa={"contexto": [declaracion_contexto]}
    )

    def coordinar(_datos):
        eventos.append("coordinar")
        return contexto

    def llamar_pixelguard(*_args, **kwargs):
        contextos.extend(kwargs["contextos_por_evidencia"][eid]["contexto"] for eid in ("e1", "e2", "e3"))
        return {"version": 1, "evidencias": [], "score": 50, "score_bruto": 50,
                "decision_umbral": "revisar", "revision_sugerida": False,
                "evidencia_determinante_id": None, "probabilidad_plagio": None,
                "probabilidad_fraude": None, "agregacion": {"metodo": "minimo_con_consenso"},
                "origen_dato": "simulado", "etapas": [], "embeddings": [],
                "artefactos": [], "perfil_id": "perfil-contexto-geotemporal"}

    def persistir(resultado, _trabajo, _perfil, payload):
        assert payload is contexto
        assert resultado["score"] == 50
        eventos.append("fijar")

    def confirmar(_analisis_id, payload):
        assert payload is contexto
        eventos.append("confirmar")
        return {"estado": "insertado", "reporte_id": trabajo["reporte_id"]}

    deps = {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_args: None,
        "descargar_origen": lambda ids: [eid.encode() for eid in ids],
        "inspeccionar_integridad": lambda _originales, _metadatos: [],
        "metadatos_por_evidencia": lambda _ids: [],
        "obtener_contexto_geotemporal_reporte": lambda _aid: (eventos.append("preparar") or {"capturado_en": objetivo, "timezone": "America/Bogota"}),
        "coordinar_contexto": coordinar,
        "persistir_contexto_geotemporal_reporte": confirmar,
        "productores_por_etapa": {"contexto": [object()]},
        "llamar_pixelguard": llamar_pixelguard,
        "validar": lambda *_args, **_kwargs: None,
        "persistir": persistir,
        "completar": lambda _aid: eventos.append("completar"),
        "reintentar": lambda *_args: eventos.append("reintentar"),
        "marcar_incompleto": lambda *_args: eventos.append("incompleto"),
        "latir": lambda _aid: None,
    }

    decision = procesar_corrida(deps)
    assert decision.accion == "completar", decision.mensaje
    assert eventos == ["preparar", "coordinar", "confirmar", "fijar", "completar"]
    assert contextos == [contexto, contexto, contexto]


def test_forma_invalida_o_rpc_contexto_geotemporal_impiden_completar():
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    declaracion_contexto = SimpleNamespace(
        productor_id="contexto_geotemporal_reporte",
        modelo_id="contexto-geotemporal-reporte",
    )
    perfil = SimpleNamespace(umbrales={}, modelos_por_etapa={}, productores_por_etapa={"contexto": [declaracion_contexto]})
    trabajo = {"analisis_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "reporte_id": "dddddddd-dddd-4ddd-8ddd-dddddddddddd", "perfil_ejecucion_id": "perfil-contexto-geotemporal", "evidencia_ids": ["e1"]}

    def ejecutar(preparar, coordinar):
        eventos = []
        decision = procesar_corrida({
            "tomar_analisis": lambda: trabajo,
            "perfil_por_id": lambda _pid: perfil,
            "registrar_acceso": lambda *_args: None,
            "descargar_origen": lambda _ids: [b"original"],
            "inspeccionar_integridad": lambda _originales, _metadatos: [],
            "metadatos_por_evidencia": lambda _ids: [],
        "obtener_contexto_geotemporal_reporte": preparar,
        "coordinar_contexto": coordinar,
        "persistir_contexto_geotemporal_reporte": lambda *_args: {
            "estado": "insertado",
            "reporte_id": trabajo["reporte_id"],
        },
        "productores_por_etapa": {"contexto": [object()]},
            "llamar_pixelguard": lambda *_args, **_kwargs: {},
            "validar": lambda *_args, **_kwargs: None,
            "persistir": lambda *_args: eventos.append("persistir"),
            "completar": lambda _aid: eventos.append("completar"),
            "reintentar": lambda *_args: eventos.append("reintentar"),
            "marcar_incompleto": lambda *_args: eventos.append("incompleto"),
            "latir": lambda _aid: None,
        })
        return decision, eventos

    decision, eventos = ejecutar(lambda _aid: {"capturado_en": objetivo}, lambda _datos: {"clave_extra": True})
    assert decision.accion == "reintentar_analisis" and eventos == ["reintentar"]
    decision, eventos = ejecutar(lambda _aid: (_ for _ in ()).throw(RuntimeError("rpc")), lambda _datos: None)
    assert decision.accion == "reintentar_analisis" and eventos == ["reintentar"]


def _deps_fallo_redaccion_contexto_geotemporal(contexto, eventos, confirmacion):
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    declaracion_contexto = SimpleNamespace(
        productor_id="contexto_geotemporal_reporte",
        modelo_id="contexto-geotemporal-reporte",
    )
    perfil = SimpleNamespace(
        umbrales={},
        modelos_por_etapa={},
        productores_por_etapa={"contexto": [declaracion_contexto]},
    )
    trabajo = {
        "analisis_id": "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        "reporte_id": "ffffffff-ffff-4fff-8fff-ffffffffffff",
        "perfil_ejecucion_id": "perfil-contexto-geotemporal",
        "evidencia_ids": ["e1", "e2", "e3"],
    }

    def coordinar_redaccion(evidencia_id, *_args, **_kwargs):
        if evidencia_id == "e2":
            raise RuntimeError("redaccion fallida")
        return {"artefactos": []}

    def confirmar(_analisis_id, payload):
        eventos.append("confirmar")
        assert payload is contexto
        return confirmacion

    def llamar_pixelguard(_originales, _vecinos, _perfil, _mediciones, _origen, **kwargs):
        eventos.append("pixelguard")
        contextos = kwargs["contextos_por_evidencia"]
        assert contextos["e1"]["contexto"] is contexto
        assert contextos["e3"]["contexto"] is contexto
        return {"artefactos": []}

    return {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_args: None,
        "descargar_origen": lambda ids: [eid.encode() for eid in ids],
        "coordinar_redaccion": coordinar_redaccion,
        "obtener_contexto_geotemporal_reporte": lambda _aid: {"capturado_en": objetivo},
        "coordinar_contexto": lambda _datos: contexto,
        "persistir_contexto_geotemporal_reporte": confirmar,
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": llamar_pixelguard,
        "persistir_parcial": lambda *_args: eventos.append("parcial"),
        "persistir": lambda *_args: eventos.append("persistir"),
        "completar": lambda _aid: eventos.append("completar"),
        "reintentar": lambda *_args: eventos.append("reintentar"),
        "marcar_incompleto": lambda *_args: eventos.append("incompleto"),
    }


def test_fallo_redaccion_confirma_contexto_antes_de_pixelguard_y_parcial():
    contexto = _contexto_e2e(datetime(2026, 9, 17, 17, tzinfo=timezone.utc))
    eventos = []
    deps = _deps_fallo_redaccion_contexto_geotemporal(
        contexto,
        eventos,
        {"estado": "insertado", "reporte_id": "ffffffff-ffff-4fff-8fff-ffffffffffff"},
    )

    decision = procesar_corrida(deps)

    assert decision.accion == "reintentar_analisis"
    assert eventos.index("confirmar") < eventos.index("pixelguard") < eventos.index("parcial")
    assert "completar" not in eventos


def test_contexto_no_confirmado_bloquea_pixelguard_parcial_y_cierre():
    contexto = _contexto_e2e(datetime(2026, 9, 17, 17, tzinfo=timezone.utc))
    eventos = []
    deps = _deps_fallo_redaccion_contexto_geotemporal(contexto, eventos, None)

    decision = procesar_corrida(deps)

    assert decision.accion == "reintentar_analisis"
    assert "pixelguard" not in eventos
    assert "parcial" not in eventos
    assert "completar" not in eventos


def test_perfil_contexto_geotemporal_sin_puertos_no_completa_ni_ejecuta_pixelguard():
    declaracion_contexto = SimpleNamespace(
        productor_id="contexto_geotemporal_reporte",
        modelo_id="contexto-geotemporal-reporte",
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"contexto": [declaracion_contexto]},
        umbrales={},
        modelos_por_etapa={},
    )
    eventos = []
    trabajo = {"analisis_id": "a", "reporte_id": "r", "perfil_ejecucion_id": "p", "evidencia_ids": []}

    decision = procesar_corrida({
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "llamar_pixelguard": lambda *_args, **_kwargs: eventos.append("pixelguard"),
        "persistir": lambda *_args: eventos.append("persistir"),
        "completar": lambda _aid: eventos.append("completar"),
        "reintentar": lambda *_args: eventos.append("reintentar"),
        "marcar_incompleto": lambda *_args: eventos.append("incompleto"),
    })

    assert decision.accion == "marcar_analisis_incompleto"
    assert decision.codigo == "contexto_geotemporal_reporte_puertos_incompletos"
    assert eventos == ["incompleto"]


def test_perfil_v5_no_adquiere_contexto_geotemporal_aunque_los_puertos_existan():
    declaracion_v5 = SimpleNamespace(
        productor_id="motor-reglas-pico-placa",
        modelo_id="motor-reglas-pico-placa",
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"contexto": [declaracion_v5]},
        umbrales={},
        modelos_por_etapa={},
    )
    eventos = []
    resultado = {"version": 1, "evidencias": [], "score": 50, "score_bruto": 50}
    trabajo = {"analisis_id": "a", "reporte_id": "r", "perfil_ejecucion_id": "p", "evidencia_ids": []}

    decision = procesar_corrida({
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_args: None,
        "descargar_origen": lambda ids: [b"original" for _ in ids],
        "obtener_contexto_geotemporal_reporte": lambda _aid: eventos.append("preparar"),
        "coordinar_contexto": lambda _datos: eventos.append("coordinar"),
        "llamar_pixelguard": lambda *_args, **_kwargs: resultado,
        "validar": lambda *_args, **_kwargs: None,
        "persistir": lambda *_args: eventos.append("persistir"),
        "completar": lambda _aid: eventos.append("completar"),
        "reintentar": lambda *_args: eventos.append("reintentar"),
        "marcar_incompleto": lambda *_args: eventos.append("incompleto"),
    })

    assert decision.accion == "completar", decision.mensaje
    assert eventos == ["persistir", "completar"]


def test_dos_coordinadores_comparten_clientes_cache_y_limitadores():
    open_meteo = OpenMeteoClient(entorno="desarrollo")
    overpass = OverpassClient(entorno="desarrollo")
    primero = CoordinadorContexto(
        open_meteo=open_meteo,
        overpass=overpass,
        entorno="desarrollo",
        fixtures={"open_meteo": {}, "osm_overpass": {}},
    )
    segundo = CoordinadorContexto(
        open_meteo=open_meteo,
        overpass=overpass,
        entorno="desarrollo",
        fixtures={"open_meteo": {}, "osm_overpass": {}},
    )

    assert primero.open_meteo is segundo.open_meteo
    assert primero.overpass is segundo.overpass
    assert primero.open_meteo.cache is segundo.open_meteo.cache
    assert primero.open_meteo.limitador is segundo.open_meteo.limitador
    assert primero.overpass.cache is segundo.overpass.cache
    assert primero.overpass.limitador is segundo.overpass.limitador
