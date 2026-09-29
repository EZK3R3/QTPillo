"""`qtpillo_api.voz.normalizacion`: cardinales, ordinales y `normalizar` con valores esperados explícitos."""

from __future__ import annotations

import re

import pytest

from qtpillo_api.voz.normalizacion import cardinal, normalizar, ordinal

SALIDA_VALIDA = re.compile(r"^[a-zñáéíóúü ,.;:?!¿¡]*$")


@pytest.mark.parametrize(
    ("numero", "forma", "esperado"),
    [
        (0, "m", "cero"),
        (1, "m", "uno"),
        (1, "a", "un"),
        (1, "f", "una"),
        (15, "m", "quince"),
        (16, "m", "dieciséis"),
        (21, "a", "veintiún"),
        (21, "f", "veintiuna"),
        (31, "a", "treinta y un"),
        (100, "m", "cien"),
        (101, "m", "ciento uno"),
        (200, "f", "doscientas"),
        (1000, "m", "mil"),
        (1001, "m", "mil uno"),
        (2026, "m", "dos mil veintiséis"),
        (21000, "m", "veintiún mil"),
        (100000, "m", "cien mil"),
        (1_000_000, "m", "un millón"),
        (1_200_000, "m", "un millón doscientos mil"),
        (2_000_000, "m", "dos millones"),
        (21_000_000, "m", "veintiún millones"),
        (1_000_000_000, "m", "mil millones"),
        (1_000_000_000_000, "m", "un billón"),
        (-4, "m", "menos cuatro"),
    ],
)
def test_cardinal(numero: int, forma: str, esperado: str) -> None:
    assert cardinal(numero, forma) == esperado


@pytest.mark.parametrize(
    ("numero", "femenino", "apocope", "esperado"),
    [
        (1, False, False, "primero"),
        (1, True, False, "primera"),
        (1, False, True, "primer"),
        (3, False, True, "tercer"),
        (13, False, False, "decimotercero"),
        (21, False, False, "vigésimo primero"),
        (22, True, False, "vigésima segunda"),
        (100, False, False, "cien"),
    ],
)
def test_ordinal(numero: int, femenino: bool, apocope: bool, esperado: str) -> None:
    assert ordinal(numero, femenino, apocope) == esperado


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        # Léxico del producto, siglas y préstamos
        ("Con QTPillo reportas una infracción.", "con cu te pillo reportas una infracción."),
        ("El código QR de Quipux e Innti.", "el código cu erre de quípux e inti."),
        ("La PWA, la API y el MCP.", "la pe doble u a, la a pe i y el eme ce pe."),
        ("SSDD, CNT, RUNT, SOAT y SIC.", "ese ese de de, ce ene te, runt, soat y sic."),
        ("MinTIC y ConVerTIC.", "min tic y con ver tic."),
        ("TalkBack, VoiceOver, NVDA, JAWS y WCAG.", "tok bak, vois óuver, ene uve de a, yos y doble u ce a ge."),
        ("El PDF, el GPS, la IA, el OCR, el CSV y el JSON.",
         "el pe de efe, el ge pe ese, la i a, el o ce erre, el ce ese uve y el yéison."),
        ("SHA-256 en el backoffice.", "sha doscientos cincuenta y seis en el bacófis."),
        ("OK, la app web y el email.", "okey, la ap güeb y el imeil."),
        ("El XYZ no existe.", "el equis ye zeta no existe."),
        ("NO REPORTES MIENTRAS CONDUCES.", "no reportes mientras conduces."),
        ("El magnificador ZoomText.", "el magnificador zum text."),
        ("Menos de k reportes.", "menos de ka reportes."),
        # Placas y enmascarado
        ("La placa ABC123 y la moto XYZ12D.", "la placa a be ce uno dos tres y la moto equis ye zeta uno dos de."),
        ("Placa ABC 123.", "placa a be ce uno dos tres."),
        ("Placa ABC•••, placa ***123 y ████.", "placa a be ce oculto, placa oculto uno dos tres y oculto."),
        # Números
        ("Tienes 1 foto, 21 días, 1 reporte y 200 personas.",
         "tienes una foto, veintiún días, un reporte y doscientas personas."),
        ("Hay 1.200 reportes y 3 500 fotos.", "hay mil doscientos reportes y tres mil quinientas fotos."),
        ("Mide 3,5 m, 0,75 y 3,05.", "mide tres coma cinco metros, cero coma setenta y cinco y tres coma cero cinco."),
        ("Hace -4 grados.", "hace menos cuatro grados."),
        ("El código 007 y la cédula 1037654321.",
         "el código cero cero siete y la cédula uno cero tres siete seis cinco cuatro tres dos uno."),
        ("Un 15 % y un 3,5%.", "un quince por ciento y un tres coma cinco por ciento."),
        ("Vale $ 1.200.000.", "vale un millón doscientos mil pesos."),
        ("Vale $2.000.000 de pesos.", "vale dos millones de pesos."),
        ("Vale $ 1.", "vale un peso."),
        ("Entre 10-20 fotos.", "entre diez a veinte fotos."),
        ("La versión 2.2 de WCAG.", "la versión dos punto dos de doble u ce a ge."),
        ("El 1.º de octubre, la 2.ª revisión, el 3er intento y el 1° lugar.",
         "el primero de octubre, la segunda revisión, el tercer intento y el primer lugar."),
        # Fechas, horas y normas
        ("El 29/09/2026.", "el veintinueve de septiembre de dos mil veintiséis."),
        ("El 2026-09-29.", "el veintinueve de septiembre de dos mil veintiséis."),
        ("El 29-sep-2026.", "el veintinueve de septiembre de dos mil veintiséis."),
        ("El 1 de octubre.", "el primero de octubre."),
        ("El 29/09.", "el veintinueve de septiembre."),
        ("En 09/2026.", "en septiembre de dos mil veintiséis."),
        ("A las 14:30.", "a las catorce y treinta."),
        ("De 8:00 a 17:00.", "de ocho a diecisiete horas."),
        ("A las 8:05 a. m. y a las 7 p. m.", "a las ocho y cinco de la mañana y a las siete de la noche."),
        ("A las 12 p. m. Luego.", "a las doce del mediodía. luego."),
        ("La Ley 1581 de 2012.", "la ley mil quinientos ochenta y uno de dos mil doce."),
        ("La 1581/2012 y la Res. 3027/2010.",
         "la mil quinientos ochenta y uno de dos mil doce y la resolución tres mil veintisiete de dos mil diez."),
        ("El C.02 y el C.24 lit. e.", "el ce cero dos y el ce veinticuatro literal e."),
        # Teléfonos, líneas y unidades
        ("Llama al 601 665 1304.", "llama al seis cero uno, seis seis cinco, uno tres cero cuatro."),
        ("O al +57 300 123 4567.", "o al más cinco siete, tres cero cero, uno dos tres, cuatro cinco seis siete."),
        ("En una emergencia, llama al 123.", "en una emergencia, llama al uno dos tres."),
        ("A 60 km/h, 1 km, 5 min, 2 h y 30 s.",
         "a sesenta kilómetros por hora, un kilómetro, cinco minutos, dos horas y treinta segundos."),
        ("Pesa 3 KiB; el máximo es 2 MB.", "pesa tres kilobaits; el máximo es dos megabaits."),
        # Abreviaturas
        ("N.° 45, No. 7 y núm. 3.", "número cuarenta y cinco, número siete y número tres."),
        ("Por ej., p. ej., etc. Luego el Dr. Pérez y la Sra. Gómez.",
         "por ejemplo, por ejemplo, etcétera. luego el doctor pérez y la señora gómez."),
        ("Art. 5 y arts. 6.", "artículo cinco y artículos seis."),
        # URL, correos y símbolos
        ("Visita https://www.qtpillo.com/verificar.", "visita cu te pillo punto com barra verificar."),
        ("Escribe a hola@qtpillo.com.", "escribe a hola arroba cu te pillo punto com."),
        ("Luz & sombra, a+b = c.", "luz y sombra, a más be igual a ce."),
        ("Sí/no.", "sí o no."),
        ("La foto 👍 ✓ «rápida» — y “bien”…", "la foto rápida, y bien."),
        ("Texto (entre paréntesis) aquí.", "texto, entre paréntesis, aquí."),
        # Markdown
        ("## Quién decide\n- **Una persona** revisa.\n- Mira [la guía](/como-funciona)",
         "quién decide. una persona revisa. mira la guía."),
        ("Usa *énfasis* aquí.", "usa énfasis aquí."),
        # Cifras Unicode, romanos, fracciones y superíndices
        ("www.²³.com", "veintitrés punto com"),
        ("Mira www.a².com hoy.", "mira a dos punto com hoy."),
        ("a@b.⁴⁵", "a arroba be punto cuarenta y cinco"),
        ("١٢٣ pesos", "ciento veintitrés pesos"),
        ("１２３ fotos", "ciento veintitrés fotos"),
        ("𝟙𝟚𝟛", "ciento veintitrés"),
        ("11:٣٠ p. m.", "once y treinta de la noche."),
        ("Capítulo Ⅷ.", "capítulo ocho."),
        ("½ %", "un medio por ciento"),
        ("Un lote de 20 m² y 1 m³.", "un lote de veinte metros cuadrados y un metro cúbico."),
        ("Mide 3 km² o 5 cm².", "mide tres kilómetros cuadrados o cinco centímetros cuadrados."),
        # Corridas que se leen una vez o se resumen
        ("%%%%%", "por ciento"),
        ("@ @ @", "arroba"),
        ("¡¡¡Hola!!! ¿¿Qué??", "¡hola! ¿qué?"),
        ("Código 1234567890123456789012345.", "código un número de veinticinco cifras."),
        ("1" + ".000" * 10, "un número de treinta y una cifras"),
        ("Hola\x00mundo y a\ud800b.", "hola mundo y a be."),
        # Puntuación y espacios
        ("¿Qué  pasó?¡Nada!", "¿qué pasó? ¡nada!"),
        ("Hola ,  mundo ;  bien", "hola, mundo; bien"),
        ("", ""),
        ("👍 ✓", ""),
    ],
)
def test_normalizar(texto: str, esperado: str) -> None:
    assert normalizar(texto) == esperado


@pytest.mark.parametrize(
    "texto",
    [
        "Tu reporte QTP-2026-000123 quedó registrado el 29/09/2026 a las 14:30 (C.02, placa ABC•••).",
        "Descarga el lector JAWS y el magnificador ZoomText; ¡es gratis!",
        "El archivo pesa 3 KiB: JPEG, PNG, WebP o HEIC… y el hash SHA-256 es público.",
        "## Título\n- **Viñeta** con [enlace](https://qtpillo.com)\n1. Paso uno",
        "Café, niño, pingüino, Ñandú, cigüeña y Ästhetik à la française ß.",
        "Símbolos: © ® ™ § ¶ → ← ↑ ↓ ∞ ≠ ≤ ≥ ± ÷ ½ ¼ € £ ¥ ¢ ¿¡",
    ],
)
def test_salida_solo_palabras_y_puntuacion_y_estable(texto: str) -> None:
    salida = normalizar(texto)
    assert SALIDA_VALIDA.match(salida), salida
    assert "  " not in salida and salida == salida.strip()
    assert normalizar(salida) == salida
