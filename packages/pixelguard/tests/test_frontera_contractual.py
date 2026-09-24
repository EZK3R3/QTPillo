"""Tests frontera PixelGuard (CA-pixelguard-frontera-contractual, T1–T3 + T5 detalle).

Estilo unittest (convención del repo): corre con `pytest` o `python3 -m unittest`.
Sin base ni red. Fixtures sintéticas + validación contra JSON Schema canónico.

Cobertura por tarea:
- T1: contrato_perfil_happy, perfil_ausente_invalido (+ contrato/perfil genéricos)
- T2: score_happy, piso_bloqueante (+ veto/piso/banda)
- T3: agregacion_happy, agregacion_divergente_vetada (+ pipeline)
- T5: detalle seguro (saneado PII/secretos/rutas)
"""

import json
import os
import sys
import unittest
from copy import deepcopy

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from qtpillo_pixelguard.agregacion import agregar  # noqa: E402
from qtpillo_pixelguard.contratos import (  # noqa: E402
    AgregacionInvalida,
    CorridaEntrada,
    EvidenciaEntrada,
    MetadatosEvidencia,
    PerfilAusente,
    PerfilInvalido,
    ResultadoInvalido,
    SenalesInsuficientes,
    sanear_texto,
    validar_forma_resultado,
    OutcomeCorrida,
)
from qtpillo_pixelguard.normalizacion import (  # noqa: E402
    normalizar_escalon,
    normalizar_rampa,
)
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    componer_corrida,
    construir_resultado,
    ejecutar_pipeline,
    evaluar_compuerta,
)
from qtpillo_pixelguard.score import banda_score, calcular_evidencia  # noqa: E402
from qtpillo_pixelguard.senales.duplicados import evaluar_near_duplicates  # noqa: E402

ESQUEMAS = os.path.join(
    os.path.dirname(__file__), "..", "..", "contracts", "schemas"
)
PERFIL_ID = "11111111-1111-4111-8111-111111111111"
EV1 = "22222222-2222-4222-8222-222222222222"
EV2 = "33333333-3333-4333-8333-333333333333"
EV3 = "44444444-4444-4444-8444-444444444444"

SENALES_FAMILIA = {
    "ia_generada_prob": "ia_generada",
    "moire_fft": "recaptura",
    "trufor_prob": "splicing",
    "splicing_prob": "splicing",
    "embedding_near_dup": "duplicado",
    "phash_dup": "duplicado",
    "gps_en_ciudad": "gps_hora",
    "hora_vs_sol": "gps_hora",
    "exif_gps_desvio": "gps_hora",
    "clima_coherente": "contexto",
    "osm_coherente": "contexto",
    "hash_coincide": "hash_cliente",
    "captura_en_vivo": "captura",
    "precision_gps": "captura",
    "exif_consistente": "metadatos",
    "c2pa_valida": "procedencia",
    "calidad_imagen": "calidad",
}

POLITICA = {
    "ia_generada_prob": "bloqueante",
    "moire_fft": "bloqueante",
    "trufor_prob": "bloqueante",
    "embedding_near_dup": "bloqueante",
    "phash_dup": "bloqueante",
    "hash_coincide": "bloqueante",
    **{k: "degradante" for k in SENALES_FAMILIA if k not in (
        "ia_generada_prob", "moire_fft", "trufor_prob",
        "embedding_near_dup", "phash_dup", "hash_coincide",
        "calidad_imagen",
    )},
    "calidad_imagen": "informativa",
    "splicing_prob": "degradante",
}

FAMILIA_PESOS = {
    "ia_generada": 0.22,
    "recaptura": 0.18,
    "splicing": 0.13,
    "duplicado": 0.13,
    "gps_hora": 0.11,
    "contexto": 0.07,
    "hash_cliente": 0.06,
    "captura": 0.05,
    "metadatos": 0.03,
    "procedencia": 0.02,
    "calidad": 0.00,
}

INTRA = {
    "ia_generada": {"ia_generada_prob": 1.0},
    "recaptura": {"moire_fft": 1.0},
    "splicing": {"trufor_prob": 0.5, "splicing_prob": 0.5},
    "duplicado": {"embedding_near_dup": 0.6, "phash_dup": 0.4},
    "gps_hora": {"gps_en_ciudad": 0.4, "hora_vs_sol": 0.3, "exif_gps_desvio": 0.3},
    "contexto": {"clima_coherente": 0.5, "osm_coherente": 0.5},
    "hash_cliente": {"hash_coincide": 1.0},
    "captura": {"captura_en_vivo": 0.6, "precision_gps": 0.4},
    "metadatos": {"exif_consistente": 1.0},
    "procedencia": {"c2pa_valida": 1.0},
    "calidad": {"calidad_imagen": 1.0},
}


def _umbrales() -> dict:
    cfg: dict = {}
    rampas = {
        "ia_generada_prob": (0.0, 1.0),
        "moire_fft": (0.0, 1.0),
        "trufor_prob": (0.0, 1.0),
        "splicing_prob": (0.0, 1.0),
        "embedding_near_dup": (0.0, 1.0),
        "hora_vs_sol": (0.0, 45.0),
        "exif_gps_desvio": (0.0, 5000.0),
        "clima_coherente": (0.0, 1.0),
        "osm_coherente": (0.0, 1.0),
        "precision_gps": (0.0, 100.0),
    }
    for clave, (bueno, malo) in rampas.items():
        cfg[clave] = {
            "normalizacion": "rampa",
            "params": {"v_bueno": bueno, "v_malo": malo},
            "umbral": (bueno + malo) / 2.0,
            "veto": None,
            "familia": SENALES_FAMILIA[clave],
            "politica": POLITICA[clave],
        }
    # phash_dup: más distancia = mejor (rampa invertida sola).
    cfg["phash_dup"] = {
        "normalizacion": "rampa",
        "params": {"v_bueno": 32.0, "v_malo": 0.0},
        "umbral": 10.0,
        "veto": {"valor": 2.0, "operador": "lte", "tope_score": 39},
        "familia": "duplicado",
        "politica": "bloqueante",
    }
    cfg["ia_generada_prob"]["veto"] = {"valor": 0.90, "operador": "gte", "tope_score": 39}
    cfg["moire_fft"]["veto"] = {"valor": 0.90, "operador": "gte", "tope_score": 39}
    cfg["embedding_near_dup"]["veto"] = {"valor": 0.95, "operador": "gte", "tope_score": 39}
    cfg["hora_vs_sol"]["veto"] = {"valor": 25.0, "operador": "gte", "tope_score": 69}
    cfg["exif_gps_desvio"]["veto"] = {"valor": 2000.0, "operador": "gte", "tope_score": 69}
    escalones = {
        "gps_en_ciudad": (100.0, 0.0, 50.0),
        "hash_coincide": (100.0, 0.0, 40.0),
        "captura_en_vivo": (100.0, 10.0, 50.0),
        "exif_consistente": (100.0, 20.0, 70.0),
        "c2pa_valida": (100.0, 10.0, 85.0),
    }
    for clave, (pv, pf, pn) in escalones.items():
        cfg[clave] = {
            "normalizacion": "escalon",
            "params": {"p_verdadero": pv, "p_falso": pf, "p_nulo": pn},
            "umbral": None,
            "veto": None,
            "familia": SENALES_FAMILIA[clave],
            "politica": POLITICA[clave],
        }
    cfg["calidad_imagen"] = {
        "normalizacion": "identidad",
        "params": {},
        "umbral": None,
        "veto": None,
        "familia": "calidad",
        "politica": "informativa",
    }
    return cfg


def perfil_valido(
    divergencia_max: float = 10.0,
    minimo_senales: int = 2,
    familias_obligatorias: list | None = None,
    metodo: str = "minimo_con_consenso",
) -> dict:
    familias = {
        fam: {"peso": peso, "senales": dict(INTRA[fam])}
        for fam, peso in FAMILIA_PESOS.items()
    }
    # Por defecto, declarar un productor por etapa del pipeline (la convención
    # multi-productor exige productor para etapas con señales esperadas en
    # umbrales; este helper garantiza que el perfil fijo de los tests cumpla
    # el nuevo contrato sin alterar los casos que ya declaran `modelos`).
    etapas_default = ["integridad", "contexto", "duplicados", "score"]
    modelos_default = [
        {"etapa": etapa, "modelo_id": PERFIL_ID} for etapa in etapas_default
    ]
    return {
        "perfil_id": PERFIL_ID,
        "pipeline": {
            "etapas": etapas_default,
            "compuertas": {},
            "minimo_senales": minimo_senales,
            "familias_obligatorias": (
                familias_obligatorias
                if familias_obligatorias is not None
                else ["ia_generada", "recaptura", "hash_cliente"]
            ),
            "near_dup_umbral": 0.92,
            "phash_hamming_max": 8,
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [
                    {"nombre": "fina", "max_m": 10},
                    {"nombre": "aceptable", "max_m": 50},
                    {"nombre": "maxima", "max_m": 200},
                ],
            },
        },
        "pesos": {"familias": familias},
        "umbrales": {"senales": _umbrales()},
        "bandas": {"umbral_bajo": 40.0, "umbral_alto": 70.0},
        "regla_agregacion": {
            "version": 1,
            "metodo": metodo,
            "divergencia_max_puntos": divergencia_max,
            "confianza_minima_veto": 0.80,
        },
        "modelos": modelos_default,
        "calibrado": False,
    }


VALORES_BASE: dict = {
    "ia_generada_prob": 0.10,
    "moire_fft": 0.12,
    "trufor_prob": 0.20,
    "splicing_prob": 0.15,
    "embedding_near_dup": 0.34,
    "phash_dup": 21.0,
    "hora_vs_sol": 5.0,
    "exif_gps_desvio": 100.0,
    "clima_coherente": 0.10,
    "osm_coherente": 0.10,
    "precision_gps": 8.0,
}
BOOLS_BASE: dict = {
    "gps_en_ciudad": True,
    "hash_coincide": True,
    "captura_en_vivo": True,
    "exif_consistente": True,
    "c2pa_valida": None,
    "calidad_imagen": None,
}


def mediciones_evidencia(
    omitir: list[str] | None = None,
    sobreescribir: dict | None = None,
    confianza: float = 0.90,
) -> list[dict]:
    omitir = set(omitir or [])
    sobreescribir = sobreescribir or {}
    meds: list[dict] = []
    for clave, familia in SENALES_FAMILIA.items():
        if clave in omitir:
            meds.append({
                "clave": clave,
                "familia": familia,
                "estado": "omitida",
                "motivo_omision": "fuente_externa_no_disponible",
                "valor": None,
                "valor_bool": None,
                "confianza": None,
                "modelo_id": None,
                "explicacion": f"{clave} omitida",
                "detalle": {},
            })
            continue
        if clave in VALORES_BASE:
            valor = sobreescribir.get(clave, VALORES_BASE[clave])
            meds.append({
                "clave": clave, "familia": familia, "estado": "evaluada",
                "motivo_omision": None, "valor": valor, "valor_bool": None,
                "confianza": sobreescribir.get(clave + "__conf", confianza),
                "modelo_id": None, "explicacion": f"{clave} medida",
                "detalle": {},
            })
        else:
            vbool = sobreescribir.get(clave, BOOLS_BASE[clave])
            meds.append({
                "clave": clave, "familia": familia, "estado": "evaluada",
                "motivo_omision": None, "valor": None, "valor_bool": vbool,
                "confianza": sobreescribir.get(clave + "__conf", confianza),
                "modelo_id": None, "explicacion": f"{clave} medida",
                "detalle": {},
            })
    return meds


def cargar_esquema(nombre: str) -> dict:
    with open(os.path.join(ESQUEMAS, nombre), encoding="utf-8") as fh:
        return json.load(fh)


def validar_esquema(instancia: dict, nombre: str = "resultado_antifraude.v1.json") -> None:
    import jsonschema

    esquema = cargar_esquema(nombre)
    # Resuelve el $ref relativo a senal_detalle.v1.json sin red.
    try:
        detalle = cargar_esquema("senal_detalle.v1.json")
        senal = esquema["$defs"]["senal"]["properties"]["detalle"]
        if senal.get("$ref") == "senal_detalle.v1.json":
            esquema["$defs"]["senal"]["properties"]["detalle"] = detalle
    except (KeyError, FileNotFoundError):
        pass
    jsonschema.validate(instancia, esquema)


class TestContratoPerfil(unittest.TestCase):
    def test_contrato_perfil_happy(self):
        perfil = cargar_perfil(perfil_valido())
        entrada = CorridaEntrada(
            perfil=perfil,
            evidencias=(
                EvidenciaEntrada(
                    evidencia_id=EV1,
                    imagen_bytes=b"\x89PNG" + bytes(64),
                    metadatos=MetadatosEvidencia(origen_captura="pwa"),
                ),
                EvidenciaEntrada(
                    evidencia_id=EV2,
                    imagen_bytes=b"\x89PNG" + bytes(64),
                    metadatos=MetadatosEvidencia(origen_captura="pwa"),
                ),
            ),
        )
        self.assertEqual(len(entrada.evidencias), 2)
        calc = [
            calcular_evidencia(EV1, mediciones_evidencia(), perfil),
            calcular_evidencia(EV2, mediciones_evidencia(), perfil),
        ]
        etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
        resultado = construir_resultado(perfil, calc, etapas)
        validar_forma_resultado(resultado)
        validar_esquema(resultado)
        self.assertEqual(resultado["version"], 1)

    def test_contrato_version_metodo_rechazados(self):
        perfil = cargar_perfil(perfil_valido())
        calc = [calcular_evidencia(EV1, mediciones_evidencia(), perfil)]
        etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
        resultado = construir_resultado(perfil, calc, etapas)
        mala_version = dict(resultado, version=2)
        with self.assertRaises(ResultadoInvalido):
            validar_forma_resultado(mala_version)
        with self.assertRaises(Exception):
            validar_esquema(mala_version)
        mal_metodo = dict(
            resultado,
            agregacion=dict(resultado["agregacion"], metodo="promedio"),
        )
        with self.assertRaises(AgregacionInvalida):
            validar_forma_resultado(mal_metodo)

    def test_composicion_publica_valida_resultado(self):
        perfil = cargar_perfil(perfil_valido())
        resultado = componer_corrida(
            perfil,
            {EV1: mediciones_evidencia()},
            {e: (lambda: {}) for e in perfil.pipeline_etapas},
        )
        self.assertIsInstance(resultado, dict)
        validar_forma_resultado(resultado)
        self.assertEqual(resultado["origen_dato"], "simulado")

    def test_composicion_publica_propaga_incompletitud(self):
        perfil = cargar_perfil(perfil_valido())
        mediciones = mediciones_evidencia()
        bloqueante = next(m for m in mediciones if m["clave"] == "ia_generada_prob")
        bloqueante.update(
            estado="fallida", motivo_omision="error_modelo", valor=None,
            valor_bool=None, confianza=None,
        )
        outcome = componer_corrida(
            perfil,
            {EV1: mediciones},
            {e: (lambda: {}) for e in perfil.pipeline_etapas},
        )
        self.assertIsInstance(outcome, OutcomeCorrida)
        self.assertEqual(outcome.estado, "incompleta")
        self.assertIsNone(outcome.resultado)
        self.assertEqual(outcome.error.codigo, "corrida_incompleta")

    def test_perfil_ausente_invalido(self):
        with self.assertRaises(PerfilAusente):
            cargar_perfil(None)
        with self.assertRaises(PerfilAusente):
            CorridaEntrada(perfil=None, evidencias=())  # type: ignore[arg-type]
        # Peso de familia que no suma 1.00.
        malo = perfil_valido()
        malo["pesos"]["familias"]["ia_generada"]["peso"] = 0.50
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Método distinto del oficial.
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(perfil_valido(metodo="promedio"))
        # Sin defaults ocultos: falta bandas.
        sin_bandas = perfil_valido()
        del sin_bandas["bandas"]
        with self.assertRaises((PerfilInvalido, PerfilAusente)):
            cargar_perfil(sin_bandas)

    def test_perfil_gobierno_vetos(self):
        malo = perfil_valido()
        # Degradante que fuerza descartar → rechazado por gobierno.
        malo["umbrales"]["senales"]["hora_vs_sol"]["veto"] = {
            "valor": 1.0, "operador": "gte", "tope_score": 39,
        }
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)

    def test_perfil_rechaza_numericos_coercibles_y_no_finitos(self):
        casos = (
            ("umbrales.senales.ia_generada_prob.veto.valor", "0.9"),
            ("umbrales.senales.ia_generada_prob.veto.valor", "no-numero"),
            ("bandas.umbral_bajo", "40"),
            ("regla_agregacion.divergencia_max_puntos", "10"),
            ("pesos.familias.ia_generada.peso", float("inf")),
        )
        for ruta, valor in casos:
            with self.subTest(ruta=ruta, valor=valor):
                malo = deepcopy(perfil_valido())
                destino = malo
                partes = ruta.split(".")
                for parte in partes[:-1]:
                    destino = destino[parte]
                destino[partes[-1]] = valor
                with self.assertRaises(PerfilInvalido):
                    cargar_perfil(malo)

    def test_perfil_rechaza_booleanos_en_numericos(self):
        casos = (
            ("pipeline.minimo_senales", True),
            ("pesos.familias.ia_generada.peso", False),
            ("umbrales.senales.ia_generada_prob.veto.valor", True),
            ("bandas.umbral_alto", False),
            ("regla_agregacion.confianza_minima_veto", True),
        )
        for ruta, valor in casos:
            with self.subTest(ruta=ruta):
                malo = deepcopy(perfil_valido())
                destino = malo
                partes = ruta.split(".")
                for parte in partes[:-1]:
                    destino = destino[parte]
                destino[partes[-1]] = valor
                with self.assertRaises(PerfilInvalido):
                    cargar_perfil(malo)

    def test_perfil_rechaza_floats_en_campos_enteros(self):
        for ruta in (
            "pipeline.minimo_senales",
            "pipeline.phash_hamming_max",
            "umbrales.senales.ia_generada_prob.veto.tope_score",
        ):
            with self.subTest(ruta=ruta):
                malo = deepcopy(perfil_valido())
                destino = malo
                partes = ruta.split(".")
                for parte in partes[:-1]:
                    destino = destino[parte]
                destino[partes[-1]] = 2.0
                with self.assertRaises(PerfilInvalido):
                    cargar_perfil(malo)


class TestScore(unittest.TestCase):
    def test_frontera_ca5_maximo_y_detalle_no_expone_vector_ni_owner(self):
        modelo = "55555555-5555-4555-8555-555555555555"
        resultado = evaluar_near_duplicates({
            "origen_dato": "real",
            "near_duplicates": {
                "estado": "ok", "modelo_id": modelo,
                "revision_modelo": "f9e44c814b77203eaa57a6bdbbd535f21ede1415",
                "candidatos": [
                    {"evidencia_similar_id": EV2, "reporte_similar_id": EV3,
                     "similitud": 0.93, "owner": "no-debe-cruzar",
                     "vector": [1.0]},
                    {"evidencia_similar_id": EV3, "reporte_similar_id": EV1,
                     "similitud": 0.97, "owner": "no-debe-cruzar",
                     "vector": [1.0]},
                ],
            },
        }, None, EV1)
        self.assertEqual(resultado["valor"], 0.97)
        detalle = resultado["detalle"]
        self.assertNotIn("owner", repr(detalle))
        self.assertNotIn("vector", repr(detalle))
        self.assertLessEqual(len(detalle["candidatos"]), 5)

    def test_score_happy(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia(
            sobreescribir={"embedding_near_dup": 0.96}
        )
        ev = calcular_evidencia(EV1, meds, perfil)
        suma = round(sum(s["contribucion"] for s in ev["senales"] if s["puntaje"] is not None), 2)
        self.assertAlmostEqual(ev["score_bruto"], suma, delta=0.05)
        self.assertEqual(ev["score"], 39)
        self.assertLessEqual(ev["score"], ev["score_bruto"])
        self.assertEqual(ev["decision_umbral"], "descartar")
        self.assertTrue(any(v["clave"] == "embedding_near_dup" for v in ev["vetos_aplicados"]))

    def test_score_renormaliza_omitidas(self):
        perfil = cargar_perfil(perfil_valido())
        omitidas = ["trufor_prob", "splicing_prob", "osm_coherente", "clima_coherente", "calidad_imagen"]
        ev = calcular_evidencia(EV1, mediciones_evidencia(omitir=omitidas), perfil)
        evaluadas = [s for s in ev["senales"] if s["estado_evaluacion"] == "evaluada"]
        self.assertAlmostEqual(sum(s["peso"] for s in evaluadas), 1.00, delta=0.001)
        self.assertAlmostEqual(
            ev["score_bruto"],
            sum(s["contribucion"] for s in evaluadas),
            delta=0.05,
        )
        self.assertEqual(len(ev["senales_omitidas"]), 5)

    def test_veto_confianza_baja_degrada(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia(
            sobreescribir={"embedding_near_dup": 0.96, "embedding_near_dup__conf": 0.5}
        )
        ev = calcular_evidencia(EV1, meds, perfil)
        self.assertEqual(ev["vetos_aplicados"], [])
        self.assertEqual(ev["score"], ev["score_bruto"])

    def test_piso_bloqueante(self):
        perfil = cargar_perfil(perfil_valido(minimo_senales=16))
        with self.assertRaises(SenalesInsuficientes):
            calcular_evidencia(
                EV1, mediciones_evidencia(omitir=["trufor_prob", "osm_coherente"]), perfil
            )
        perfil2 = cargar_perfil(
            perfil_valido(minimo_senales=1, familias_obligatorias=["ia_generada"])
        )
        meds = mediciones_evidencia(omitir=["ia_generada_prob"])
        with self.assertRaises(SenalesInsuficientes):
            calcular_evidencia(EV1, meds, perfil2)

    def test_banda_score(self):
        self.assertEqual(banda_score(39, 40, 70), "descartar")
        self.assertEqual(banda_score(40, 40, 70), "revisar")
        self.assertEqual(banda_score(69.99, 40, 70), "revisar")
        self.assertEqual(banda_score(70, 40, 70), "aceptar")

    def test_score_no_es_probabilidad(self):
        perfil = cargar_perfil(perfil_valido())
        ev = calcular_evidencia(EV1, mediciones_evidencia(), perfil)
        # La evidencia no porta probabilidad_fraude (solo la raíz, null sin
        # calibración): el score es índice ordenado, no probabilidad.
        self.assertNotIn("probabilidad_fraude", ev)
        etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
        resultado = construir_resultado(perfil, [ev], etapas)
        self.assertIsNone(resultado["probabilidad_fraude"])
        validar_esquema(resultado)

    def test_normalizacion_rampa_escalon(self):
        self.assertAlmostEqual(normalizar_rampa(0.0, 0.0, 1.0), 100.0)
        self.assertAlmostEqual(normalizar_rampa(1.0, 0.0, 1.0), 0.0)
        # Invertida sola: más distancia phash = mejor.
        self.assertAlmostEqual(normalizar_rampa(32.0, 32.0, 0.0), 100.0)
        self.assertAlmostEqual(normalizar_rampa(0.0, 32.0, 0.0), 0.0)
        self.assertEqual(normalizar_escalon(True, 100, 0, 50), 100)
        self.assertEqual(normalizar_escalon(None, 100, 0, 50), 50)


class TestAgregacionPipeline(unittest.TestCase):
    def _ev(self, eid, score, bruto=80.0):
        return {
            "evidencia_id": eid, "score": score, "score_bruto": bruto,
            "vetos_aplicados": [], "senales_omitidas": [],
            "probabilidad_plagio": 0.0,
        }

    def test_agregacion_happy(self):
        perfil = cargar_perfil(perfil_valido(divergencia_max=25.0))
        ag = agregar(
            [self._ev(EV1, 82.0), self._ev(EV2, 74.0), self._ev(EV3, 68.0)], perfil
        )
        self.assertEqual(ag["score"], 68.0)
        self.assertEqual(ag["evidencia_determinante_id"], EV3)
        self.assertFalse(ag["revision_sugerida"])
        self.assertIsNone(ag["probabilidad_fraude"])

    def test_agregacion_criterio_plan(self):
        perfil = cargar_perfil(perfil_valido(divergencia_max=10.0))
        ag = agregar(
            [self._ev(EV1, 82.0), self._ev(EV2, 61.0), self._ev(EV3, 74.0)], perfil
        )
        self.assertEqual(ag["score"], 61.0)
        self.assertEqual(ag["evidencia_determinante_id"], EV2)
        self.assertAlmostEqual(ag["promedio"], 72.33, delta=0.01)
        self.assertAlmostEqual(ag["divergencia"], 11.33, delta=0.01)
        self.assertTrue(ag["revision_sugerida"])

    def test_agregacion_divergente_vetada(self):
        perfil = cargar_perfil(perfil_valido(divergencia_max=8.0))
        ag = agregar([self._ev(EV1, 90.0), self._ev(EV2, 55.0)], perfil)
        self.assertEqual(ag["score"], 55.0)
        self.assertAlmostEqual(ag["divergencia"], 17.5, delta=0.01)
        self.assertTrue(ag["revision_sugerida"])
        # Veto en una evidencia veta el reporte.
        vetada = self._ev(EV2, 39.0, bruto=61.0)
        vetada["vetos_aplicados"] = [{
            "clave": "embedding_near_dup", "valor": 0.96,
            "umbral_veto": 0.95, "tope_score": 39, "operador": "gte",
        }]
        ag2 = agregar([self._ev(EV1, 82.0), vetada], perfil)
        self.assertEqual(ag2["score"], 39.0)
        # Método alternativo → rechazo sin resultado válido.
        perfil_malo = perfil_valido(metodo="promedio")
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(perfil_malo)

    def test_agregacion_plagio_max(self):
        perfil = cargar_perfil(perfil_valido())
        a = self._ev(EV1, 80.0); a["probabilidad_plagio"] = 0.2
        b = self._ev(EV2, 70.0); b["probabilidad_plagio"] = 0.66
        ag = agregar([a, b], perfil)
        self.assertAlmostEqual(ag["probabilidad_plagio"], 0.66)

    def test_pipeline_orden_compuertas(self):
        bruto = perfil_valido()
        bruto["pipeline"]["etapas"] = ["duplicados", "integridad", "score"]
        bruto["pipeline"]["compuertas"] = {
            "duplicados": {"cualquiera": [
                {"clave": "ia_generada_prob", "operador": "lte", "valor": 50.0}
            ]}
        }
        perfil = cargar_perfil(bruto)
        regs = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas},
                                 valores_para_compuertas={"ia_generada_prob": 80.0})
        self.assertEqual([r["etapa"] for r in regs], ["duplicados", "integridad", "score"])
        self.assertEqual([r["orden"] for r in regs], [1, 2, 3])
        self.assertEqual(regs[0]["estado"], "omitida")
        self.assertEqual(regs[0]["motivo_omision"], "sin_sospecha_previa")
        self.assertEqual(regs[1]["estado"], "ok")
        self.assertIn("latencia_modelo_ms", regs[1]["metricas"])

    def test_pipeline_fallo_trazado(self):
        perfil = cargar_perfil(perfil_valido())

        def _falla():
            raise RuntimeError("modelo caído")

        regs = ejecutar_pipeline(
            perfil,
            {"integridad": _falla, "contexto": (lambda: {}),
             "duplicados": (lambda: {}), "score": (lambda: {})},
        )
        por_etapa = {r["etapa"]: r for r in regs}
        self.assertEqual(por_etapa["integridad"]["estado"], "fallido")
        self.assertIn("modelo", por_etapa["integridad"]["error"])

    def test_pipeline_compuerta_eval(self):
        self.assertTrue(evaluar_compuerta(None, {}))
        self.assertTrue(evaluar_compuerta(
            {"todas": [{"clave": "a", "operador": "gte", "valor": 1}]}, {"a": 2.0}))
        self.assertFalse(evaluar_compuerta(
            {"todas": [{"clave": "a", "operador": "gte", "valor": 5}]}, {"a": 2.0}))
        self.assertFalse(evaluar_compuerta(
            {"cualquiera": [{"clave": "ausente", "operador": "gte", "valor": 1}]}, {}))


class TestDetalleSeguro(unittest.TestCase):
    def test_detalle_sin_pii(self):
        sucio = "DNI 12345678 foto /Users/x/foto.jpg token sk-abc123 mail a@b.com"
        limpio = sanear_texto(sucio)
        self.assertNotIn("12345678", limpio)
        self.assertNotIn("/Users/x/foto.jpg", limpio)
        self.assertNotIn("sk-abc123", limpio)
        self.assertNotIn("a@b.com", limpio)
        self.assertLessEqual(len(limpio), 2000)

    def test_detalle_acotado(self):
        self.assertLessEqual(len(sanear_texto("x" * 5000)), 2000)


class TestFronteraNegativos(unittest.TestCase):
    def test_fallo_bloqueante_no_emite_score(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia()
        for med in meds:
            if med["clave"] == "ia_generada_prob":
                med.update(
                    estado="fallida",
                    motivo_omision="error_modelo",
                    valor=None,
                    valor_bool=None,
                    confianza=None,
                )
        with self.assertRaisesRegex(ResultadoInvalido, "señal bloqueante"):
            calcular_evidencia(EV1, meds, perfil)

    def test_familia_de_medicion_no_puede_sobrescribir_perfil(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia()
        meds[0]["familia"] = "contexto"
        with self.assertRaises(ResultadoInvalido):
            calcular_evidencia(EV1, meds, perfil)

    def test_fallida_preservada_no_serializa_omitida(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia()
        for med in meds:
            if med["clave"] == "osm_coherente":
                med["estado"] = "fallida"
                med["motivo_omision"] = "error_modelo"
                med["valor"] = None
                med["valor_bool"] = None
                med["confianza"] = None
        ev = calcular_evidencia(EV1, meds, perfil)
        por_clave = {s["clave"]: s for s in ev["senales"]}
        senal = por_clave["osm_coherente"]
        self.assertEqual(senal["estado_evaluacion"], "fallida")
        self.assertEqual(senal["motivo_omision"], "error_modelo")
        self.assertIsNone(senal["puntaje"])
        self.assertIsNone(senal["valor"])
        self.assertEqual(senal["peso"], 0.0)
        # La salida conserva tres estados y no colapsa fallida en omitida.
        estados = {s["estado_evaluacion"] for s in ev["senales"]}
        self.assertIn("fallida", estados)
        self.assertIn("evaluada", estados)

    def test_fallida_sin_motivo_rechazada(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia()
        for med in meds:
            if med["clave"] == "osm_coherente":
                med["estado"] = "fallida"
                med["motivo_omision"] = None
        with self.assertRaises(ResultadoInvalido):
            calcular_evidencia(EV1, meds, perfil)

    def test_resultado_rechaza_campos_extra(self):
        perfil = cargar_perfil(perfil_valido())
        calc = [calcular_evidencia(EV1, mediciones_evidencia(), perfil)]
        etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
        resultado = construir_resultado(perfil, calc, etapas)
        con_extra = dict(resultado, campo_fantasma="x")
        with self.assertRaises(ResultadoInvalido):
            validar_forma_resultado(con_extra)
        with self.assertRaises(Exception):
            validar_esquema(con_extra)
        res2 = construir_resultado(perfil, calc, etapas)
        res2["evidencias"][0]["senales"] = [
            dict(s, extra_interno="y") for s in res2["evidencias"][0]["senales"]
        ]
        with self.assertRaises(ResultadoInvalido):
            validar_forma_resultado(res2)

    def test_perfil_incompleto_rechazado_sin_defaults(self):
        # Sin compuertas explícitas.
        malo = perfil_valido()
        del malo["pipeline"]["compuertas"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Sin familias_obligatorias explícitas.
        malo = perfil_valido()
        del malo["pipeline"]["familias_obligatorias"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Sin modelos explícitos (array vacío o dict ninguno).
        malo = perfil_valido()
        del malo["modelos"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Sin near_dup/phash explícitos.
        malo = perfil_valido()
        del malo["pipeline"]["near_dup_umbral"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        malo = perfil_valido()
        del malo["pipeline"]["phash_hamming_max"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Sin politica explícita en una señal.
        malo = perfil_valido()
        del malo["umbrales"]["senales"]["moire_fft"]["politica"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        # Sin calibrado explícito.
        malo = perfil_valido()
        del malo["calibrado"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)

    def test_modelos_array_forma_real_perfil_por_id(self):
        bruto = perfil_valido()
        # Cada etapa del pipeline exige productor (con señales esperadas),
        # así que el array `modelos` cubre las 4 etapas por defecto.
        bruto["modelos"] = [
            {"etapa": "integridad", "modelo_id": PERFIL_ID,
             "clave": "emb", "version": "v1"},
            {"etapa": "contexto", "modelo_id": PERFIL_ID,
             "clave": "emb", "version": "v1"},
            {"etapa": "duplicados", "modelo_id": PERFIL_ID,
             "clave": "emb", "version": "v1"},
            {"etapa": "score", "modelo_id": EV1,
             "clave": "reglas", "version": "v1"},
        ]
        perfil = cargar_perfil(bruto)
        # Backward compat: el computed_field `modelos_por_etapa` retorna el
        # primer modelo escalar por etapa (consumido por `analisis.py:326-327`).
        self.assertEqual(perfil.modelos_por_etapa["duplicados"], PERFIL_ID)
        self.assertEqual(perfil.modelos_por_etapa["score"], EV1)
        # Multi-productor real preservado en `productores_por_etapa`.
        self.assertEqual(len(perfil.productores_por_etapa["duplicados"]), 1)
        self.assertEqual(
            perfil.productores_por_etapa["duplicados"][0].modelo_id, PERFIL_ID,
        )
        self.assertEqual(perfil.productores_por_etapa["score"][0].modelo_id, EV1)
        # Item sin modelo_id → rechazo.
        malo = perfil_valido()
        del malo["modelos"]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        malo = perfil_valido()
        malo["modelos"] = [{"etapa": "duplicados"}]
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)

    def test_perfil_ejecucion_directa_incompleta_rechazada(self):
        from qtpillo_pixelguard.perfil import PerfilEjecucion

        base = cargar_perfil(perfil_valido()).model_dump()
        for campo in (
            "productores_por_etapa",
            "calibrado",
            "near_dup_umbral",
            "phash_hamming_max",
        ):
            kwargs = dict(base)
            del kwargs[campo]
            with self.assertRaises(Exception, msg=f"directa sin {campo}"):
                PerfilEjecucion(**kwargs)

    def test_familia_invalida_en_senal_no_final_rechazada(self):
        malo = perfil_valido()
        primera = next(iter(malo["umbrales"]["senales"]))
        malo["umbrales"]["senales"][primera]["familia"] = "inexistente"
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)

    def test_politica_invalida_en_senal_no_final_rechazada(self):
        malo = perfil_valido()
        primera = next(iter(malo["umbrales"]["senales"]))
        malo["umbrales"]["senales"][primera]["politica"] = "inexistente"
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)

    def test_orden_invertido_no_oculta_invalidez(self):
        bueno = perfil_valido()
        claves = list(reversed(list(bueno["umbrales"]["senales"].keys())))
        invertidas = {k: dict(bueno["umbrales"]["senales"][k]) for k in claves}
        objetivo = claves[0]
        invertidas[objetivo] = dict(invertidas[objetivo], familia="inexistente")
        malo = perfil_valido()
        malo["umbrales"]["senales"] = invertidas
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo)
        bueno2 = perfil_valido()
        claves2 = list(reversed(list(bueno2["umbrales"]["senales"].keys())))
        invertidas2 = {k: dict(bueno2["umbrales"]["senales"][k]) for k in claves2}
        objetivo2 = claves2[0]
        invertidas2[objetivo2] = dict(
            invertidas2[objetivo2], politica="inexistente"
        )
        malo2 = perfil_valido()
        malo2["umbrales"]["senales"] = invertidas2
        with self.assertRaises(PerfilInvalido):
            cargar_perfil(malo2)

    def test_contrato_pydantic_extra_forbid(self):
        from qtpillo_pixelguard.contratos import CorridaEntrada as _CE

        perfil = cargar_perfil(perfil_valido())
        with self.assertRaises(Exception):
            _CE(
                perfil=perfil,
                evidencias=(
                    EvidenciaEntrada(
                        evidencia_id=EV1,
                        imagen_bytes=b"\x89PNG" + bytes(8),
                        metadatos=MetadatosEvidencia(origen_captura="pwa"),
                    ),
                ),
                origen_dato="simulado",
                campo_extra="no_permitido",
            )


def _artefacto_redactada(regiones: object) -> dict:
    """Artefacto `redactada` mínimo con las regiones indicadas (costura)."""
    return {
        "evidencia_id": EV1,
        "tipo": "redactada",
        "ruta_storage": f"{EV1}/{EV1}/{EV1}_redactada.jpg",
        "sha256": "a" * 64,
        "mime": "image/jpeg",
        "tamano_bytes": 10,
        "ancho_px": 8,
        "alto_px": 8,
        "modelo_id": PERFIL_ID,
        "regiones_redactadas": regiones,
    }


def _resultado_con_artefacto(artefacto: dict) -> dict:
    perfil = cargar_perfil(perfil_valido())
    calc = [calcular_evidencia(EV1, mediciones_evidencia(), perfil)]
    etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
    return construir_resultado(perfil, calc, etapas, artefactos=[artefacto])


class TestRegionesRedactadasArtefacto(unittest.TestCase):
    """Costura de `artefactos[].regiones_redactadas` al formato canónico.

    Repro de la corrida live c42b9720: NeuralMask emite objetos `{tipo, bbox}`
    (formato `regiones_redactadas.v1`) y el contrato del resultado exigía arrays.
    """

    def _resultado_valido(self) -> dict:
        return _resultado_con_artefacto(_artefacto_redactada([
            {"tipo": "rostro", "bbox": [0.10, 0.20, 0.30, 0.40]},
        ]))

    def test_formato_canonico_de_neuralmask_valida(self):
        resultado = _resultado_con_artefacto(_artefacto_redactada([
            {"tipo": "rostro", "bbox": [0.10, 0.20, 0.30, 0.40]},
            {"tipo": "placa", "bbox": [0.50, 0.55, 0.70, 0.80]},
        ]))
        validar_forma_resultado(resultado)
        validar_esquema(resultado)

    def test_bbox_con_enteros_normalizados_valida(self):
        resultado = _resultado_con_artefacto(_artefacto_redactada([
            {"tipo": "rostro", "bbox": [0, 0, 1, 1]},
        ]))
        validar_forma_resultado(resultado)
        validar_esquema(resultado)

    def test_regiones_nulas_validan(self):
        resultado = _resultado_con_artefacto(_artefacto_redactada(None))
        validar_forma_resultado(resultado)
        validar_esquema(resultado)

    def _rechazada(self, regiones: object) -> None:
        malo = self._resultado_valido()
        malo["artefactos"][0]["regiones_redactadas"] = regiones
        with self.assertRaises(ResultadoInvalido):
            validar_forma_resultado(malo)
        with self.assertRaises(Exception):
            validar_esquema(malo)

    def test_arrays_formato_viejo_rechazados(self):
        self._rechazada([[0.1, 0.2, 0.3, 0.4]])

    def test_objeto_sin_bbox_rechazado(self):
        self._rechazada([{"tipo": "rostro"}])

    def test_bbox_fuera_de_rango_rechazada(self):
        self._rechazada([{"tipo": "rostro", "bbox": [0.1, 0.2, 0.3, 1.5]}])

    def test_bbox_con_largo_invalido_rechazada(self):
        self._rechazada([{"tipo": "rostro", "bbox": [0.1, 0.2, 0.3]}])

    def test_tipo_desconocido_rechazado(self):
        self._rechazada([{"tipo": "cabeza", "bbox": [0.1, 0.2, 0.3, 0.4]}])

    def test_campos_extra_en_region_rechazados(self):
        self._rechazada([
            {"tipo": "rostro", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.9},
        ])


class TestCorreccionIntermedia(unittest.TestCase):
    def test_directa_familia_invalida_en_senal_no_final_rechazada(self):
        from qtpillo_pixelguard.perfil import PerfilEjecucion

        base = cargar_perfil(perfil_valido()).model_dump()
        claves = list(base["umbrales"].keys())
        objetivo = claves[1] if len(claves) > 1 else claves[0]
        mutados = {k: dict(v) for k, v in base["umbrales"].items()}
        mutados[objetivo] = dict(mutados[objetivo], familia="inexistente")
        with self.assertRaises(Exception):
            PerfilEjecucion(**dict(base, umbrales=mutados))

    def test_directa_politica_invalida_en_senal_no_final_rechazada(self):
        from qtpillo_pixelguard.perfil import PerfilEjecucion

        base = cargar_perfil(perfil_valido()).model_dump()
        claves = list(base["umbrales"].keys())
        objetivo = claves[1] if len(claves) > 1 else claves[0]
        mutados = {k: dict(v) for k, v in base["umbrales"].items()}
        mutados[objetivo] = dict(mutados[objetivo], politica="inexistente")
        with self.assertRaises(Exception):
            PerfilEjecucion(**dict(base, umbrales=mutados))

    def test_directa_familia_politica_ausente_rechazada(self):
        from qtpillo_pixelguard.perfil import PerfilEjecucion

        base = cargar_perfil(perfil_valido()).model_dump()
        claves = list(base["umbrales"].keys())
        objetivo = claves[1] if len(claves) > 1 else claves[0]
        sin_familia = {k: dict(v) for k, v in base["umbrales"].items()}
        sin_familia[objetivo] = {
            k: v for k, v in sin_familia[objetivo].items() if k != "familia"
        }
        with self.assertRaises(Exception):
            PerfilEjecucion(**dict(base, umbrales=sin_familia))
        sin_politica = {k: dict(v) for k, v in base["umbrales"].items()}
        sin_politica[objetivo] = {
            k: v for k, v in sin_politica[objetivo].items() if k != "politica"
        }
        with self.assertRaises(Exception):
            PerfilEjecucion(**dict(base, umbrales=sin_politica))

    def test_fallida_valida_con_motivo_aceptada(self):
        perfil = cargar_perfil(perfil_valido())
        meds = mediciones_evidencia()
        for med in meds:
            if med["clave"] == "osm_coherente":
                med["estado"] = "fallida"
                med["motivo_omision"] = "error_modelo"
                med["valor"] = None
                med["valor_bool"] = None
                med["confianza"] = None
        ev = calcular_evidencia(EV1, meds, perfil)
        por_clave = {s["clave"]: s for s in ev["senales"]}
        self.assertEqual(por_clave["osm_coherente"]["estado_evaluacion"], "fallida")
        self.assertEqual(por_clave["osm_coherente"]["motivo_omision"], "error_modelo")
        etapas = ejecutar_pipeline(perfil, {e: (lambda: {}) for e in perfil.pipeline_etapas})
        resultado = construir_resultado(perfil, [ev], etapas)
        validar_forma_resultado(resultado)
        validar_esquema(resultado)


if __name__ == "__main__":
    unittest.main()
