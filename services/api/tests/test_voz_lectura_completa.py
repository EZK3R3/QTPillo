"""DA-74, N-01 — de punta a punta con la configuración real de `es_ES-carlfm-x_low` (sin sesión ONNX): una frase real de
hasta 160 caracteres cargada de cifras se prepara COMPLETA o es 422 `lectura_demasiado_larga`; nunca se lee recortada.

«Completa» se comprueba sin depender de la normalización: la última palabra del texto está en la última frase preparada
y cada palabra corriente del texto (minúsculas, cuatro letras o más) aparece, en orden, en lo preparado. La
configuración es una copia byte a byte del `.onnx.json` que fija `voz.manifiesto.json` (se verifica su SHA-256).
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import pytest

import dobles_voz as dv
from qtpillo_api.voz.motor import MOTIVO_LECTURA_LARGA, MotorVoz, TextoNoAdmitido

RAIZ_API = Path(__file__).resolve().parents[1]
CONFIG = RAIZ_API / "tests" / "datos" / "voz_carlfm_config.json"
PALABRA = re.compile(r"[a-záéíóúñü]+")
HUELLA = "9f2c" * 16
FRASES = [
    f"Huella SHA-256 {HUELLA} del expediente QTP-2026-000123, verificada hoy.",
    "Si ves un choque, llama al 601 665 1304 o al 123 desde cualquier teléfono, de día o de noche, sin costo alguno.",
    "La multa de $ 1.234.567 se paga hasta el 30/09/2026 a las 14:30 en la oficina de tránsito de la carrera 43A número 10-20.",
    "El reporte QTP-2026-000123 del 29/09/2026 a las 8:05 a. m. se clasificó como C.14, pico y placa, y quedó en revisión.",
    "Tus datos se tratan según la Ley 1581 de 2012 y el Decreto 1377 de 2013; puedes consultarlos, corregirlos o pedir que se borren.",
    "Entre el 1/10/2026 y el 31/12/2026 hubo 12.345 reportes, 6.789 aprobados (55 %) y 4.321 descartados, con 1.235 pendientes todavía.",
    "Placas ABC123, DEF456 y GHI789 con 3, 4 y 5 como último dígito no circulan el lunes 29/09/2026 de 6:00 a 20:00, en toda la ciudad.",
    f"Huellas {HUELLA} y {HUELLA} iguales.",
    "Radicados " + " ".join(str(3001234560 + i) for i in range(13)) + ".",
]


@pytest.fixture(scope="module")
def motor() -> MotorVoz:
    from qtpillo_api.voz import piper

    return MotorVoz.con_sesion(dv.SesionFalsa(), piper.cargar_config(CONFIG), piper.preparar, nombre=dv.NOMBRE_VOZ)


def palabras(texto: str) -> list[str]:
    return PALABRA.findall(texto.lower())


def test_la_configuracion_de_prueba_es_la_del_manifiesto() -> None:
    manifiesto = json.loads((RAIZ_API / "voz.manifiesto.json").read_text(encoding="utf-8"))
    entrada = next(a for a in manifiesto["archivos"] if a["destino"].endswith(".onnx.json"))
    datos = CONFIG.read_bytes()
    assert (hashlib.sha256(datos).hexdigest(), len(datos)) == (entrada["sha256"], entrada["bytes"])


@pytest.mark.parametrize("texto", FRASES, ids=lambda t: t[:24])
def test_lo_preparado_se_lee_completo_o_es_422_nunca_recortado(motor: MotorVoz, texto: str) -> None:
    assert len(texto) <= 160
    try:
        lectura = motor.preparar(texto, 1)
    except TextoNoAdmitido as exc:
        assert (exc.ruta, exc.motivo) == ("$/texto", MOTIVO_LECTURA_LARGA)
        return
    assert lectura.normalizados <= 600 and len(lectura.frases) <= 6
    assert palabras(texto)[-1] in palabras(lectura.frases[-1].texto), "la última palabra del texto se lee"
    leidas = palabras(" ".join(frase.texto for frase in lectura.frases))
    posicion = 0
    for palabra in (p for p in texto.split() if p.isalpha() and p.islower() and len(p) >= 4):
        assert palabra in leidas[posicion:], f"falta «{palabra}» en lo preparado"
        posicion = leidas.index(palabra, posicion) + 1


def test_trece_radicados_leidos_cifra_a_cifra_superan_el_tope_y_son_422(motor: MotorVoz) -> None:
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.preparar(FRASES[-1], 1)
    assert exc.value.motivo == MOTIVO_LECTURA_LARGA


def test_las_frases_corrientes_con_cifras_se_leen(motor: MotorVoz) -> None:
    leidas = [texto for texto in FRASES[:-2] if motor.preparar(texto, 1).frases]
    assert len(leidas) == len(FRASES) - 2, "ninguna frase corriente de hasta 160 caracteres con cifras se rechaza"
