"""Regenera los corpus dorados de la voz (`services/api/tests/datos/voz_corpus_{es419,es}.json`) con espeak-ng.

Herramienta de desarrollo, NO del producto: espeak-ng y phonemizer son GPL-3 y nunca son dependencia de
`services/api` ni se importan desde `src` o sus pruebas. Exige un entorno aparte (fuera de uv y de `uv.lock`) con
`espeakng-loader` y `phonemizer-fork`:

    python -m venv <carpeta fuera del repo>/.venv
    <carpeta>/.venv/Scripts/python -m pip install espeakng-loader phonemizer-fork
    <carpeta>/.venv/Scripts/python services/api/herramientas/voz_referencia.py [--oraciones 520] [--palabras 1500]
        [--voz es-419 es]

Los dos corpus tienen las mismas oraciones y palabras; solo cambia la voz de espeak (`es-419` o `es`).

Qué hace, siempre en el mismo orden para que el corpus sea reproducible:

1. Extrae los textos visibles de `apps/web/src/app/**/*.ts` (sin `*.spec.ts`): literales de cadena y plantillas en
   línea, sin etiquetas, interpolaciones ni clases CSS; se queda con frases de tres palabras o más.
2. Las divide en oraciones, las pasa por `qtpillo_api.voz.normalizacion.normalizar` y descarta duplicadas.
3. Añade las oraciones generales de `ORACIONES_GENERALES` (fenómenos que el producto no cubre: ll, y, rr, gü, x,
   hiatos, acento secundario, clíticos, asimilación nasal entre palabras).
4. Elige hasta `--oraciones` (todas las generales y las del producto repartidas por archivo) y hasta `--palabras`
   palabras únicas de todos los textos normalizados (primero las más frecuentes).
5. Fonemiza cada oración y cada palabra aislada con `EspeakBackend(<voz>, preserve_punctuation=True,
   with_stress=True)` y escribe `{texto, fonemas_espeak}`; `texto` es el texto YA normalizado.

La prueba `test_voz_fonetica.py` compara `fonemizar(texto, voz)` con `fonemas_espeak` palabra por palabra.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(RAIZ / "services/api/src"))

from qtpillo_api.voz.normalizacion import normalizar  # noqa: E402

DATOS = RAIZ / "services/api/tests/datos"
CORPUS = {"es-419": DATOS / "voz_corpus_es419.json", "es": DATOS / "voz_corpus_es.json"}
WEB = RAIZ / "apps/web/src/app"

ORACIONES_GENERALES = [
    "Hola mundo, ¿cómo estás?",
    "La ciudad de Medellín tiene tránsito pesado.",
    "Llamar al guardia, pingüino, yo, lluvia, jirafa, gente, queso, guerra, perro, pero.",
    "Un validador humano revisa cada reporte antes de tomar una decisión.",
    "El pico y placa rige hoy para las placas terminadas en cuatro y cinco.",
    "Estacionar sobre el andén bloquea el paso de las personas con discapacidad.",
    "Ninguna infracción se aprueba sin revisión humana.",
    "Puedes verificar la integridad de tu expediente con el código QR.",
    "El motociclista circulaba sin casco por la avenida Oriental.",
    "Mi casa y tu casa son nuestras casas, pero sus casas no.",
    "Cuando llegues, me avisas si quieres que te lleve hasta donde vives.",
    "Yo te lo di a ella para que lo use con su amigo por la noche.",
    "Él dijo que ella no estaba aquí, sino allá con ellos.",
    "Nos vemos mañana entre las ocho y las nueve.",
    "Según la norma, ningún vehículo puede estacionar sobre el andén.",
    "Como te dije, lo que importa es la seguridad de todos.",
    "¿Qué es esto? ¿Dónde está? ¿Cuándo llega? ¿Por qué no?",
    "¡Cuidado con el bus que viene por el carril exclusivo!",
    "El camión se detuvo en la esquina del parque Berrío.",
    "La guerra del agua y el ruido de la calle no dejaban dormir.",
    "El niño y la niña comen pan, queso, huevos y chocolate.",
    "La cigüeña voló sobre el puente con vergüenza.",
    "El examen fue exacto y el éxito, extraordinario.",
    "En Francia, en Bogotá y en Cali hay mucho tráfico.",
    "Hay que ahuyentar a las palomas del techo.",
    "La responsabilidad administrativa exige información internacional.",
    "El huevo, el hueso y el hielo están en la nevera.",
    "Construir, destruir, incluir y concluir son verbos regulares.",
    "La ruina del circuito gratuito fue un juicio rápido.",
    "El rey y la reina de Cuba viajaron en mayo.",
    "Leer, creer y proveer tienen hiatos; país, maíz y baúl también.",
    "La autopista tiene seis carriles y veinte semáforos.",
    "Hoy es jueves, mañana es viernes y el sábado descanso.",
    "El conductor del taxi habló con el agente de tránsito.",
    "Una bicicleta, un carro y una moto quedaron mal parqueados.",
    "Los peatones cruzan por la cebra cuando el semáforo está en verde.",
    "La señal de pare obliga a detenerse por completo.",
    "Circular en contravía es una falta grave.",
    "El vehículo invadió el espacio público frente al colegio.",
    "Gracias por ayudar a que la ciudad sea más segura.",
    "Se prohíbe usar el celular mientras se conduce.",
    "Las cámaras de fotodetección no reemplazan al ciudadano.",
    "El ciudadano toma la foto y el sistema calcula un puntaje.",
    "Quien reporta de mala fe puede perder el acceso.",
    "Tus datos personales se protegen conforme a la ley.",
    "La evidencia queda sellada con una huella criptográfica.",
    "Cualquier persona puede comprobar que el expediente no cambió.",
    "El algoritmo sugiere, pero la decisión final es humana.",
    "Hubo un choque leve entre dos automóviles en la glorieta.",
    "La grúa se llevó el carro que estaba en el andén.",
    "Revisa la ortografía, la gramática y la puntuación.",
    "El inglés, el francés y el alemán son idiomas extranjeros.",
    "Ayer llovió mucho y hoy hace sol.",
    "Llegó el lunes, se fue el martes y volvió el miércoles.",
    "Enero, febrero, marzo, abril, mayo y junio.",
    "Julio, agosto, septiembre, octubre, noviembre y diciembre.",
    "Uno, dos, tres, cuatro, cinco, seis, siete, ocho, nueve y diez.",
    "Once, doce, trece, catorce, quince, dieciséis, diecisiete, dieciocho y diecinueve.",
    "Veinte, veintiuno, veintidós, veintitrés, veinticuatro, veinticinco y veintiséis.",
    "Treinta, cuarenta, cincuenta, sesenta, setenta, ochenta y noventa.",
    "Cien, ciento uno, doscientos, trescientos, cuatrocientos y quinientos.",
    "Seiscientos, setecientos, ochocientos, novecientos, mil y un millón.",
    "Primero, segundo, tercero, cuarto, quinto y sexto.",
    "A, be, ce, de, e, efe, ge, hache, i, jota, ka, ele, eme, ene, eñe.",
    "O, pe, cu, erre, ese, te, u, uve, doble u, equis, ye, zeta.",
    "El chofer y el mecánico arreglaron el freno.",
    "La llanta se pinchó en la carretera hacia Rionegro.",
    "Ella llevaba una llave amarilla en el bolsillo.",
    "Yo ya lo sabía; ayer se lo dije al vecino.",
    "El yate y el yeso llegaron con la yegua.",
    "Con llave, con yeso, un yate y en llamas.",
    "Sin miedo, con fuerza, con frecuencia y en frente.",
    "Un gato, un juego, un favor, un beso y un perro.",
    "El agua, el hacha y el águila.",
    "Los hijos de los vecinos juegan en el jardín.",
    "Gente, gigante, jefe, jirafa y joven.",
    "Guerra, guitarra, pingüino, lingüística y agüero.",
    "Queso, quince, química, quiosco y quórum.",
    "Excelente, excepción, explicar, experto y extremo.",
    "México, Texas y Oaxaca tienen equis.",
    "Acción, lección, dirección y corrección.",
    "Adopta, apto, óptimo, septiembre y captura.",
    "Club, álbum, récord, fórmula y sándwich.",
    "Automáticamente, rápidamente y fácilmente.",
    "Antiguo, averiguar, desagüe y paraguas.",
    "Obvio, obstáculo, absoluto y abstracto.",
    "Psicología, pseudónimo, gnomo y neumático.",
    "Himno, hierro, hielo, huella, huerta y ahí.",
    "Desde aquí hasta allá, sobre la mesa y bajo la silla.",
    "Hacia el norte, contra el viento, tras la puerta y ante el juez.",
    "Durante la noche, mediante un permiso y según el reglamento.",
    "Aunque llueva, porque quiero, pues bien y mientras tanto.",
    "Este carro, esa moto y aquel bus.",
    "Todo, nada, algo, alguien, nadie y cualquiera.",
    "Mucho, poco, bastante, demasiado y suficiente.",
    "Nuestro barrio, vuestra casa, su calle y mis vecinos.",
    "Muy bien, tan rápido, más lento y menos ruido.",
    "¿Quién llamó? ¿Cuál prefieres? ¿Cuánto cuesta? ¿Cómo llego?",
    "No sé si vendrá, pero sí sé que lo intentará.",
    "El té, el tú, el mí y el más llevan tilde diacrítica.",
    "Deja la moto en el parqueadero y camina dos cuadras.",
    "El semáforo peatonal emite un sonido para las personas ciegas.",
    "Oye, ¿viste el accidente en la carrera setenta?",
    "Ahorita te llamo, parcero.",
    "La ciclorruta está bloqueada por un carro particular.",
    "El agente impuso un comparendo por exceso de velocidad.",
    "El reglamento prohíbe estacionar en zonas de cargue y descargue.",
    "La fotomulta llegó al correo del propietario.",
    "Hay trancón en la avenida Las Vegas por obras.",
    "Los buses del metro plus usan un carril exclusivo.",
    "La autoridad de tránsito revisará la evidencia en las próximas horas.",
    "Si no hay suficiente evidencia, el reporte se devuelve.",
    "Aprobado, rechazado, devuelto y en revisión.",
    "La transparencia genera confianza en la ciudadanía.",
    "Este servicio no reemplaza los canales oficiales de denuncia.",
    "Recuerda activar el GPS antes de tomar la foto.",
    "El huracán y el terremoto afectaron la región.",
    "Israel, alrededor, honra y enredo.",
    "Caro, carro, pero, perro, coro, corro.",
    "Reír, reúne, prohíbe, rehúsa y aúlla.",
    "Cuidado, ciudad, viuda, fui, Luis y huir.",
    "Aula, auto, causa, Europa, deuda y euro.",
    "Peine, seis, aire, baile, oigo y boina.",
    "Hay, muy, soy, estoy, voy, doy, rey y ley.",
    "Veintiún días, treinta y un años y cuarenta y una fotos.",
    "Dos mil veintiséis, mil novecientos noventa y nueve y dos mil doce.",
    "Cero coma cinco, tres coma catorce y cien por ciento.",
]

_LITERAL = re.compile(r"'((?:[^'\\\n]|\\.){6,})'|\"((?:[^\"\\\n]|\\.){6,})\"|`((?:[^`\\]|\\.){6,})`", re.S)
_ETIQUETA = re.compile(r"<[^>]*>")
_INTERPOLACION = re.compile(r"\{\{.*?\}\}|\$\{[^}]*\}", re.S)
_BLOQUE = re.compile(r"@(?:if|else|for|switch|case|defer|empty)\b[^{]*\{|\}")
_CODIGO = re.compile(r"[{}\[\]<>=$|\\_]|=>|\(\)|\.ts\b|\.html\b|^\s*[a-z]+[A-Z]\w*\s*$|https?://")


def textos_web(raiz: Path = WEB) -> list[tuple[str, str]]:
    """(archivo, texto) de cada literal visible de la web, en orden de archivo."""
    salida: list[tuple[str, str]] = []
    for archivo in sorted(raiz.rglob("*.ts")):
        if archivo.name.endswith(".spec.ts"):
            continue
        fuente = archivo.read_text(encoding="utf-8")
        fuente = re.sub(r"^\s*(?:import|export \* from)\b.*$", "", fuente, flags=re.M)
        fuente = re.sub(r"/\*.*?\*/|^\s*//.*$", "", fuente, flags=re.S | re.M)
        for coincidencia in _LITERAL.finditer(fuente):
            literal = next(g for g in coincidencia.groups() if g is not None)
            if coincidencia.group(3) is not None:
                literal = _INTERPOLACION.sub(" ", literal)
                literal = _BLOQUE.sub("\n", literal)
                trozos = re.split(r"\n\s*\n|<[^>]*>", literal)
            else:
                trozos = [literal]
            for trozo in trozos:
                texto = _ETIQUETA.sub(" ", trozo).replace("\\'", "'").replace('\\"', '"').replace("\\n", " ")
                texto = re.sub(r"&nbsp;|&#160;", " ", texto)
                texto = re.sub(r"\s+", " ", texto).strip()
                if es_prosa(texto):
                    salida.append((str(archivo.relative_to(RAIZ)).replace("\\", "/"), texto))
    return salida


def es_prosa(texto: str) -> bool:
    """Frase visible en español: tres palabras o más, casi solo letras, sin sintaxis de código ni clases CSS."""
    palabras = texto.split()
    if len(palabras) < 3 or _CODIGO.search(texto):
        return False
    if sum(1 for p in palabras if re.search(r"[-:/]", p) and not re.search(r"\d", p)) > len(palabras) * 0.3:
        return False
    letras = sum(1 for c in texto if c.isalpha() or c.isspace())
    if letras < len(texto) * 0.8:
        return False
    return bool(re.search(r"\b(?:el|la|de|que|en|y|los|las|un|una|tu|se|con|para|por|no)\b", texto.lower()))


def oraciones(texto: str) -> list[str]:
    partes = re.split(r"(?<=[.!?])\s+(?=[¿¡«\"A-ZÁÉÍÓÚÑ0-9])", texto)
    return [p.strip() for p in partes if p.strip()]


def elegir(maximo_oraciones: int, maximo_palabras: int) -> tuple[list[str], list[str]]:
    por_archivo: dict[str, list[str]] = {}
    vistos: set[str] = set()
    todas: list[str] = []
    for archivo, texto in textos_web():
        for oracion in oraciones(texto):
            normal = normalizar(oracion)
            if len(normal.split()) < 2 or normal in vistos:
                continue
            vistos.add(normal)
            todas.append(normal)
            por_archivo.setdefault(archivo, []).append(normal)
    generales = []
    for oracion in ORACIONES_GENERALES:
        normal = normalizar(oracion)
        if normal not in vistos:
            vistos.add(normal)
            generales.append(normal)
            todas.append(normal)
    elegidas = list(generales)
    colas = [list(v) for _, v in sorted(por_archivo.items())]
    while len(elegidas) < maximo_oraciones and any(colas):
        for cola in colas:
            if cola and len(elegidas) < maximo_oraciones:
                elegidas.append(cola.pop(0))
    frecuencia = Counter(p for t in todas for p in re.findall(r"[a-zñáéíóúü]+", t))
    palabras = [p for p, _ in sorted(frecuencia.items(), key=lambda par: (-par[1], par[0]))][:maximo_palabras]
    return elegidas, sorted(palabras)


def fonemizar_espeak(textos: list[str], voz: str = "es-419") -> tuple[list[str], str]:
    import espeakng_loader
    from phonemizer.backend.espeak.wrapper import EspeakWrapper

    EspeakWrapper.set_library(espeakng_loader.get_library_path())
    EspeakWrapper.set_data_path(espeakng_loader.get_data_path())
    from phonemizer.backend import EspeakBackend

    motor = EspeakBackend(voz, preserve_punctuation=True, with_stress=True)
    salida = motor.phonemize(textos, strip=True, njobs=1)
    return salida, ".".join(str(v) for v in motor.version())


def _json_por_lineas(corpus: dict[str, object]) -> str:
    """JSON válido con un par por línea: diffs legibles al regenerar."""
    lineas = ["{"]
    claves = list(corpus)
    for i, clave in enumerate(claves):
        valor = corpus[clave]
        coma = "," if i < len(claves) - 1 else ""
        if isinstance(valor, list):
            lineas.append(f" {json.dumps(clave)}: [")
            for j, par in enumerate(valor):
                lineas.append("  " + json.dumps(par, ensure_ascii=False) + ("," if j < len(valor) - 1 else ""))
            lineas.append(f" ]{coma}")
        else:
            lineas.append(f" {json.dumps(clave)}: {json.dumps(valor, ensure_ascii=False)}{coma}")
    lineas.append("}")
    return "\n".join(lineas) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--oraciones", type=int, default=520)
    parser.add_argument("--palabras", type=int, default=1500)
    parser.add_argument("--voz", nargs="+", choices=sorted(CORPUS), default=["es-419", "es"])
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    elegidas, palabras = elegir(args.oraciones, args.palabras)
    for voz in args.voz:
        fonemas_oraciones, version = fonemizar_espeak(elegidas, voz)
        fonemas_palabras, _ = fonemizar_espeak(palabras, voz)
        corpus = {
            "descripcion": f"Corpus dorado de la voz: texto normalizado y su fonemización con espeak-ng {voz} "
            "(services/api/herramientas/voz_referencia.py).",
            "voz": voz,
            "espeak": version,
            "oraciones": [{"texto": t, "fonemas_espeak": f}
                          for t, f in zip(elegidas, fonemas_oraciones, strict=True)],
            "palabras": [{"texto": t, "fonemas_espeak": f} for t, f in zip(palabras, fonemas_palabras, strict=True)],
        }
        salida = CORPUS[voz]
        salida.parent.mkdir(parents=True, exist_ok=True)
        salida.write_bytes(_json_por_lineas(corpus).encode("utf-8"))
        print(f"{voz}: {len(elegidas)} oraciones y {len(palabras)} palabras → {salida} (espeak-ng {version})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
