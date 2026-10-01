"""T21 — el conocimiento curado del asistente cumple su contrato, el mapa real de la app y las reglas de redacción.

Sin red ni base: lee `qtpillo_dominio/asistente/conocimiento.json`, el esquema `asistente_conocimiento.v1` y los
archivos de rutas de la web. Comprueba que:

- el archivo valida contra `packages/contracts/schemas/asistente_conocimiento.v1.json`;
- las rutas públicas son exactamente las de `RUTAS_PUBLICAS` (`rutas-publicas.ts`), con la misma etiqueta, y las del
  personal existen en `backoffice.routes.ts` (y en `admin.routes.ts` para `/backoffice/admin/**`);
- cada ruta la enlaza al menos una ficha y cada enlace es una ruta del mapa visible para la audiencia de la ficha;
- cada fuente es un archivo del repo y, en código TypeScript o Python, el símbolo tras `#` existe en ese archivo;
- las fichas `publico` no hablan de score, umbrales, pesos, señales, bandas, confianza ni porcentajes, ni dan montos
  en pesos; ninguna ficha nombra D.02 ni usa signos de admiración, emojis, tablas o URLs externas;
- los hechos que el asistente no puede equivocar (casco C.24 literal e, 123, no reportar conduciendo, los correos de
  atención, QTPillo no multa, la placa no sale del teléfono, la cuenta opcional con correo y contraseña, que nadie de
  QTPillo pide la contraseña y que el equipo entra con la misma cuenta) están en sus fichas;
- la recuperación léxica del dominio lleva preguntas típicas a la ficha que las responde.
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import cache
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

RAIZ = Path(__file__).resolve().parents[3]
CONOCIMIENTO = RAIZ / "packages" / "dominio" / "src" / "qtpillo_dominio" / "asistente" / "conocimiento.json"
ESQUEMA = RAIZ / "packages" / "contracts" / "schemas" / "asistente_conocimiento.v1.json"
WEB = RAIZ / "apps" / "web" / "src" / "app"
RUTAS_PUBLICAS_TS = WEB / "compartido" / "institucional" / "rutas-publicas.ts"
APP_ROUTES_TS = WEB / "app.routes.ts"
BACKOFFICE_ROUTES_TS = WEB / "funcionalidades" / "backoffice" / "backoffice.routes.ts"
# Rutas hijas de segundo nivel del backoffice que el conocimiento enlaza: segmento → archivo que las declara.
ARCHIVOS_HIJOS_BACKOFFICE = {"admin": WEB / "funcionalidades" / "backoffice" / "admin" / "admin.routes.ts"}

# AC-05.5: las rutas del personal que el asistente puede enlazar.
RUTAS_PERSONAL = {
    "/backoffice",
    "/backoffice/metricas",
    "/backoffice/mapa",
    "/backoffice/integracion",
    "/backoffice/verificar",
    "/backoffice/admin/catalogos",
}
# `/verificar` se registra en las tres superficies (`app.routes.ts`, `const verificar`); el resto de lo público, en
# `portal` y `todo`.
RUTAS_PUBLICAS_EN_TODAS = {"/verificar"}

VOCABULARIO_INTERNO = re.compile(r"score|umbral|peso|senal|banda|confianza|%")
MONTO = re.compile(r"\$|\bcop\b|\d{1,3}(?:\.\d{3})+")
D02 = re.compile(r"\bd\s*\.\s*0?2\b", re.IGNORECASE)
EMOJI = re.compile("[\U0001f000-\U0001faff☀-➿⬀-⯿️‍]")
ENLACE_MARKDOWN = re.compile(r"\]\(([^)\s]*)\)")
EXTENSIONES_CON_SIMBOLO = {".ts", ".py"}


@cache
def conocimiento() -> dict[str, Any]:
    return json.loads(CONOCIMIENTO.read_text(encoding="utf-8"))


def fichas() -> list[dict[str, Any]]:
    return conocimiento()["fichas"]


def rutas() -> dict[str, dict[str, Any]]:
    return {r["ruta"]: r for r in conocimiento()["rutas"]}


def plegar(texto: str) -> str:
    """Minúsculas y sin tildes (ñ → n): «Señal» y «senal» cuentan como la misma palabra."""
    return "".join(c for c in unicodedata.normalize("NFD", texto.lower()) if unicodedata.category(c) != "Mn")


def textos_de(ficha: dict[str, Any]) -> list[str]:
    return [ficha["titulo"], ficha["contenido"], *ficha["palabras_clave"], *ficha["preguntas"]]


def rutas_publicas_de_la_web() -> dict[str, str]:
    """`ruta` → `etiqueta` de cada entrada de `RUTAS_PUBLICAS` (solo ese arreglo, no el resto del archivo)."""
    fuente = RUTAS_PUBLICAS_TS.read_text(encoding="utf-8")
    bloque = re.search(r"export const RUTAS_PUBLICAS\b[^=]*=\s*\[(.*?)\n\];", fuente, re.DOTALL)
    assert bloque, "no se encontró RUTAS_PUBLICAS en rutas-publicas.ts"
    pares = re.findall(r"\{\s*ruta:\s*'(/[^']*)',\s*etiqueta:\s*'([^']*)'", bloque.group(1))
    assert pares, "RUTAS_PUBLICAS sin entradas reconocibles"
    return dict(pares)


def caminos_declarados(archivo: Path) -> set[str]:
    return set(re.findall(r"\bpath:\s*'([^']*)'", archivo.read_text(encoding="utf-8")))


# ---------------------------------------------------------------------------------------------------------------------
# Contrato
# ---------------------------------------------------------------------------------------------------------------------


def test_valida_contra_el_esquema_asistente_conocimiento_v1() -> None:
    esquema = json.loads(ESQUEMA.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(esquema)
    errores = sorted(
        f"{'/'.join(str(p) for p in e.absolute_path)}: {e.message}"
        for e in Draft202012Validator(esquema).iter_errors(conocimiento())
    )
    assert errores == []


def test_ids_rutas_y_titulos_unicos() -> None:
    ids = [f["id"] for f in fichas()]
    assert len(ids) == len(set(ids))
    caminos = [r["ruta"] for r in conocimiento()["rutas"]]
    assert len(caminos) == len(set(caminos))
    titulos = [plegar(f["titulo"]) for f in fichas()]
    assert len(titulos) == len(set(titulos))


def test_cada_ficha_tiene_palabras_clave_distintas_y_preguntas_bien_formadas() -> None:
    for ficha in fichas():
        claves = [plegar(c) for c in ficha["palabras_clave"]]
        assert len(claves) == len(set(claves)), ficha["id"]
        for pregunta in ficha["preguntas"]:
            assert pregunta.startswith("¿") and pregunta.endswith("?"), (ficha["id"], pregunta)


# ---------------------------------------------------------------------------------------------------------------------
# Mapa de rutas
# ---------------------------------------------------------------------------------------------------------------------


def test_rutas_publicas_son_exactamente_rutas_publicas_de_la_web_con_su_etiqueta() -> None:
    publicas = {r: datos["etiqueta"] for r, datos in rutas().items() if datos["audiencia"] == "publico"}
    assert publicas == rutas_publicas_de_la_web()


def test_superficies_de_las_rutas_publicas() -> None:
    assert re.search(r"const verificar\s*=\s*\{\s*path:\s*'verificar'", APP_ROUTES_TS.read_text(encoding="utf-8"))
    for camino, datos in rutas().items():
        if datos["audiencia"] != "publico":
            continue
        esperadas = {"portal", "todo"} | ({"backoffice"} if camino in RUTAS_PUBLICAS_EN_TODAS else set())
        assert set(datos["superficies"]) == esperadas, camino


def test_rutas_del_personal_son_las_del_backoffice_y_existen() -> None:
    personales = {r: d for r, d in rutas().items() if d["audiencia"] == "personal"}
    assert set(personales) == RUTAS_PERSONAL
    del_backoffice = caminos_declarados(BACKOFFICE_ROUTES_TS)
    for camino, datos in personales.items():
        assert set(datos["superficies"]) == {"backoffice", "todo"}, camino
        partes = camino.strip("/").split("/")
        assert partes[0] == "backoffice" and len(partes) <= 3, camino
        if len(partes) == 1:
            assert "" in del_backoffice, camino
            continue
        assert partes[1] in del_backoffice, camino
        if len(partes) == 3:
            assert partes[2] in caminos_declarados(ARCHIVOS_HIJOS_BACKOFFICE[partes[1]]), camino


def test_cada_ruta_la_enlaza_al_menos_una_ficha() -> None:
    enlazadas = {e for f in fichas() for e in f["enlaces"]}
    assert set(rutas()) - enlazadas == set()


def test_enlaces_son_rutas_del_mapa_visibles_para_la_audiencia_de_la_ficha() -> None:
    mapa = rutas()
    for ficha in fichas():
        for enlace in ficha["enlaces"]:
            assert enlace in mapa, (ficha["id"], enlace)
            if ficha["audiencia"] == "publico":
                assert mapa[enlace]["audiencia"] == "publico", (ficha["id"], enlace)


def test_hay_fichas_de_las_dos_audiencias() -> None:
    audiencias = [f["audiencia"] for f in fichas()]
    assert audiencias.count("publico") >= 20
    assert audiencias.count("personal") >= 8


# ---------------------------------------------------------------------------------------------------------------------
# Fuentes
# ---------------------------------------------------------------------------------------------------------------------


def test_fuentes_son_archivos_del_repo_y_sus_simbolos_existen() -> None:
    for ficha in fichas():
        for fuente in ficha["fuentes"]:
            ruta, _, ancla = fuente.partition("#")
            assert ".." not in Path(ruta).parts, (ficha["id"], fuente)
            archivo = RAIZ / ruta
            assert archivo.is_file(), (ficha["id"], fuente)
            if ancla and archivo.suffix in EXTENSIONES_CON_SIMBOLO:
                assert re.search(rf"\b{re.escape(ancla)}\b", archivo.read_text(encoding="utf-8")), (ficha["id"], fuente)


# ---------------------------------------------------------------------------------------------------------------------
# Redacción
# ---------------------------------------------------------------------------------------------------------------------


def test_lo_publico_no_habla_del_motor_antifraude_ni_de_porcentajes_ni_montos() -> None:
    for ficha in fichas():
        if ficha["audiencia"] != "publico":
            continue
        for texto in textos_de(ficha):
            plegado = plegar(texto)
            assert not VOCABULARIO_INTERNO.search(plegado), (ficha["id"], texto)
            assert not MONTO.search(plegado), (ficha["id"], texto)
    for camino, datos in rutas().items():
        if datos["audiencia"] == "publico":
            assert not VOCABULARIO_INTERNO.search(plegar(datos["descripcion"])), camino


def test_ninguna_ficha_nombra_d02_ni_usa_admiracion_emojis_tablas_ni_urls_externas() -> None:
    textos = [(f["id"], t) for f in fichas() for t in textos_de(f)]
    textos += [(camino, f"{datos['etiqueta']} {datos['descripcion']}") for camino, datos in rutas().items()]
    for origen, texto in textos:
        assert not D02.search(texto), (origen, texto)
        assert "!" not in texto and "¡" not in texto, (origen, texto)
        assert not EMOJI.search(texto), (origen, texto)
        assert "http" not in texto.lower() and "www." not in texto.lower(), (origen, texto)
    for ficha in fichas():
        assert not any(linea.lstrip().startswith("|") for linea in ficha["contenido"].splitlines()), ficha["id"]


def test_enlaces_markdown_del_contenido_son_rutas_del_mapa() -> None:
    mapa = rutas()
    for ficha in fichas():
        for destino in ENLACE_MARKDOWN.findall(ficha["contenido"]):
            assert destino in mapa, (ficha["id"], destino)
            if ficha["audiencia"] == "publico":
                assert mapa[destino]["audiencia"] == "publico", (ficha["id"], destino)


REMITE_A_CANALES = re.compile(r"escribenos|escribirnos|canal(es)? de (atencion|proteccion)|correo de accesibilidad")
CORREO_DEL_PILOTO = re.compile(r"(atencion|datos\.personales|accesibilidad|notificaciones\.judiciales)@qtpillo\.com")


def test_toda_ficha_que_remite_a_los_canales_da_el_correo_y_los_numeros_reales() -> None:
    """Quien remite a los canales dice a qué correo escribir (DA-78) y, para emergencias o señas, el 123 y Signos en Red."""
    remiten = [f for f in fichas() if f["audiencia"] == "publico" and REMITE_A_CANALES.search(plegar(f["contenido"]))]
    assert {"contacto.pqrsd", "estados.decididos", "privacidad.derechos"} <= {f["id"] for f in remiten}
    for ficha in remiten:
        contenido = plegar(ficha["contenido"])
        assert CORREO_DEL_PILOTO.search(contenido), ficha["id"]
        assert "123" in contenido and "signos en red" in contenido, ficha["id"]
        assert "demostracion" not in contenido and "qtpillo.example" not in contenido, ficha["id"]


HECHOS_OBLIGATORIOS = [
    ("que-es", ["no pone multas", "piloto", "123", "ninguna infraccion se aprueba sin que una persona la revise"]),
    ("seguridad.al-reportar", ["123", "no atiende emergencias", "atencion@qtpillo.com", "signos en red"]),
    ("seguridad.conduciendo", ["no reportes mientras conduces"]),
    ("infracciones.casco", ["c.24 literal e"]),
    ("infracciones.catalogo", ["c.02", "c.03", "c.14", "c.24 literal e", "b.03", "resolucion 3027 de 2010"]),
    ("infracciones.valores", ["cambia cada ano", "no pone multas"]),
    ("pico-y-placa", ["en tu telefono", "no se guarda ni se envia", "c.14"]),
    ("contacto.pqrsd", ["atencion@qtpillo.com", "datos.personales@qtpillo.com", "123", "601 665 1304"]),
    (
        "cuenta.mi-cuenta",
        ["la cuenta es opcional", "no envia avisos por correo", "nadie de qtpillo te pedira tu contrasena"],
    ),
    ("cuenta.crear", ["correo y una contrasena", "codigo de 6 digitos", "tus reportes pasan a tu cuenta"]),
    ("cuenta.ingresar", ["correo y tu contrasena", "olvidaste tu contrasena", "no pasan a la cuenta"]),
    (
        "cuenta.recuperar-contrasena",
        [
            "olvidaste tu contrasena",
            "cerramos tu sesion en los demas dispositivos",
            "nadie de qtpillo te pedira tu contrasena",
        ],
    ),
    ("cuenta.equipo", ["misma cuenta", "ir al backoffice", "seguir en el portal"]),
    ("mis-reportes.sesion-anonima", ["no envia avisos por correo", "crea una cuenta con tu correo y una contrasena"]),
    ("estados.en-curso", ["no envia avisos por correo"]),
    ("estados.decididos", ["no envia avisos por correo"]),
    ("privacidad.derechos", ["datos.personales@qtpillo.com", "ley 1581 de 2012"]),
    ("asistente.sobre", ["innti", "puede equivocarse", "no guarda las conversaciones", "no decide reportes"]),
    ("ia.propone-persona-decide", ["no aprueba reportes ni pone multas", "puedes excluir tus fotos"]),
    (
        "privacidad.entrenamiento",
        [
            "excluir mis fotos del entrenamiento",
            "la foto original",
            "la exclusion no se puede deshacer",
            "sin fotos ni placa",
            "cloudflare",
        ],
    ),
    ("privacidad.fotos", ["salvo que las excluyas"]),
    ("privacidad.datos-plazos", ["cloudflare", "se retiran cuando se borra el expediente"]),
    ("personal.score", ["la ia sugiere, no dictamina", "no es una probabilidad"]),
    ("personal.propuestas", ["la ia sugiere, no dictamina", "candidatas sustentadas"]),
    ("personal.decision", ["10 a 2000 caracteres", "creaste tu"]),
]


@pytest.mark.parametrize(("id_ficha", "frases"), HECHOS_OBLIGATORIOS, ids=[h[0] for h in HECHOS_OBLIGATORIOS])
def test_hechos_que_el_asistente_no_puede_equivocar(id_ficha: str, frases: list[str]) -> None:
    por_id = {f["id"]: f for f in fichas()}
    assert id_ficha in por_id
    contenido = plegar(por_id[id_ficha]["contenido"])
    for frase in frases:
        assert frase in contenido, (id_ficha, frase)


# ---------------------------------------------------------------------------------------------------------------------
# Recuperación con el corpus real
# ---------------------------------------------------------------------------------------------------------------------

PREGUNTAS_TIPICAS = [
    ("publico", "¿QTPillo pone multas?", "que-es"),
    ("publico", "¿Puedo reportar mientras manejo?", "seguridad.conduciendo"),
    ("publico", "Hubo un accidente, ¿qué hago?", "seguridad.al-reportar"),
    ("publico", "La cámara no me deja tomar la foto", "reportar.camara-ubicacion"),
    ("publico", "No tengo internet, ¿se pierde mi reporte?", "reportar.sin-internet"),
    ("publico", "¿Por qué mi reporte quedó No verificable?", "estados.no-verificable"),
    ("publico", "¿Quién ve mis fotos?", "privacidad.fotos"),
    ("publico", "¿Usan mis fotos para entrenar la inteligencia artificial?", "privacidad.entrenamiento"),
    ("publico", "¿Cómo excluyo mis fotos del entrenamiento?", "privacidad.entrenamiento"),
    ("publico", "Una moto va sin casco, ¿qué código es?", "infracciones.casco"),
    ("publico", "¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?", "pico-y-placa"),
    ("publico", "¿Cómo pongo una queja?", "contacto.pqrsd"),
    ("publico", "¿Eres una inteligencia artificial? ¿guardas la conversación?", "asistente.sobre"),
    ("publico", "¿Cómo inicio sesión?", "cuenta.ingresar"),
    ("publico", "¿Cómo creo una cuenta?", "cuenta.crear"),
    ("publico", "¿Cómo conservo los reportes que hice sin cuenta?", "cuenta.crear"),
    ("publico", "Olvidé mi contraseña, ¿qué hago?", "cuenta.recuperar-contrasena"),
    ("publico", "¿Cómo cierro sesión en todos mis dispositivos?", "cuenta.mi-cuenta"),
    ("publico", "Soy validador, ¿cómo entro al backoffice?", "cuenta.equipo"),
    ("personal", "¿Qué significa la banda revisión media?", "personal.score"),
    ("personal", "¿Qué hago con un reporte en error de análisis?", "personal.error-analisis"),
    ("personal", "¿Qué son las candidatas de NeuroCNT?", "personal.propuestas"),
]


@pytest.mark.parametrize(
    ("audiencia", "pregunta", "esperada"), PREGUNTAS_TIPICAS, ids=[p[2] for p in PREGUNTAS_TIPICAS]
)
def test_recuperacion_lleva_preguntas_tipicas_a_su_ficha(audiencia: str, pregunta: str, esperada: str) -> None:
    from qtpillo_dominio.asistente.conocimiento import cargar_conocimiento

    encontradas = [c.ficha.id for c in cargar_conocimiento(CONOCIMIENTO).buscar(pregunta, audiencia, limite=3)]
    assert encontradas[:1] == [esperada], encontradas


def test_recuperacion_publica_nunca_devuelve_fichas_del_personal() -> None:
    from qtpillo_dominio.asistente.conocimiento import cargar_conocimiento

    corpus = cargar_conocimiento(CONOCIMIENTO)
    personales = {f["id"] for f in fichas() if f["audiencia"] == "personal"}
    for _, pregunta, _ in PREGUNTAS_TIPICAS:
        encontradas = {c.ficha.id for c in corpus.buscar(pregunta, "publico", limite=10)}
        assert encontradas & personales == set(), pregunta


def test_el_paquete_carga_el_mismo_archivo() -> None:
    from qtpillo_dominio.asistente.conocimiento import cargar_conocimiento

    del_paquete = cargar_conocimiento()
    assert del_paquete.version == conocimiento()["version"]
    assert [f.id for f in del_paquete.fichas] == [f["id"] for f in fichas()]
