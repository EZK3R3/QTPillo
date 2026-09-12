"""Pruebas del inspector local del worker con lectores en memoria."""

import os
import struct
import sys
import unittest
import zlib

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))

from qtpillo_worker.adaptadores.fuentes.integridad import (  # noqa: E402
    OriginalInvalido,
    inspeccionar_evidencias,
    inspeccionar_original,
)


def png(ancho=8, alto=6):
    firma = b"\x89PNG\r\n\x1a\n"
    contenido = struct.pack(">IIBBBBB", ancho, alto, 8, 2, 0, 0, 0)
    tipo = b"IHDR"
    ihdr = struct.pack(">I", len(contenido)) + tipo + contenido
    ihdr += struct.pack(">I", zlib.crc32(tipo + contenido) & 0xffffffff)
    iend_tipo = b"IEND"
    iend = struct.pack(">I", 0) + iend_tipo
    iend += struct.pack(">I", zlib.crc32(iend_tipo) & 0xffffffff)
    return firma + ihdr + iend


def jpeg(ancho=8, alto=6, progresivo=False, payload=b"\x01"):
    sof = 0xC2 if progresivo else 0xC0
    sof_payload = bytes([8]) + struct.pack(">HH", alto, ancho) + bytes([1, 1, 0x11, 0])
    sof_segment = b"\xff" + bytes([sof]) + struct.pack(">H", len(sof_payload) + 2) + sof_payload
    sos_payload = bytes([1, 1, 0, 0, 63, 0])
    sos = b"\xff\xda" + struct.pack(">H", len(sos_payload) + 2) + sos_payload
    return b"\xff\xd8" + sof_segment + sos + payload + b"\xff\xd9"


def webp_vp8x_only(ancho=8, alto=6):
    payload = bytes([0]) + b"\x00\x00\x00" + (ancho - 1).to_bytes(3, "little")
    payload += (alto - 1).to_bytes(3, "little")
    chunk = b"VP8X" + struct.pack("<I", len(payload)) + payload
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


def webp_chunk(tipo, payload, padding=b"\x00"):
    chunk = tipo + struct.pack("<I", len(payload)) + payload
    return chunk + (padding if len(payload) & 1 and padding is not None else b"")


def webp_vp8l(padding=b"\x00"):
    # The inspector only needs the lossless frame header and dimensions.
    chunk = webp_chunk(b"VP8L", b"\x2f\x00\x00\x00\x00\x00\x00", padding)
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


def webp_anmf(subchunk_padding=b"\x00", outer_padding=b"\x00"):
    frame_header = b"\x00" * 16
    payload = frame_header + webp_chunk(b"VP8L", b"\x2f\x00\x00\x00\x00\x00\x00", subchunk_padding)
    return b"RIFF" + struct.pack("<I", 4 + len(webp_chunk(b"ANMF", payload, outer_padding))) + b"WEBP" + webp_chunk(b"ANMF", payload, outer_padding)


class TestInspectorWorker(unittest.TestCase):
    def test_lector_falso_de_una_a_tres_evidencias(self):
        for cantidad in (1, 2, 3):
            hechos = inspeccionar_evidencias([png()] * cantidad, origen_dato="simulado")
            self.assertEqual(len(hechos), cantidad)
            self.assertTrue(all(h.estado == "valida" for h in hechos))
            self.assertTrue(all(h.origen_dato == "simulado" for h in hechos))

    def test_paridad_mismo_fixture_mismo_hecho(self):
        dev = inspeccionar_original(png(), origen_dato="simulado")
        prod = inspeccionar_original(png(), origen_dato="simulado")
        self.assertEqual(dev.model_dump(), prod.model_dump())

    def test_metadato_inconsistente_no_se_inventa(self):
        hecho = inspeccionar_original(
            png(), metadatos={"mime": "image/jpeg", "ancho_px": 99}, origen_dato="real"
        )
        self.assertEqual(hecho.estado, "valida")
        self.assertFalse(hecho.metadatos["coherentes"])
        self.assertEqual(hecho.origen_dato, "real")

    def test_ausente_ilegible_y_limite(self):
        self.assertEqual(inspeccionar_original(None).estado, "ausente")
        self.assertEqual(inspeccionar_original(b"no-es-imagen").estado, "ilegible")
        with self.assertRaises(OriginalInvalido):
            inspeccionar_evidencias([png()] * 4)

    def test_formatos_truncados_o_corruptos_son_ilegibles(self):
        png_corrupta = bytearray(png())
        png_corrupta[-1] ^= 0xFF
        casos = [
            png()[:-1],
            bytes(png_corrupta),
            b"\xff\xd8\xff\xc0\x00\x11" ,
            b"RIFF\x1e\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00",
        ]
        for datos in casos:
            self.assertEqual(inspeccionar_original(datos).estado, "ilegible")

    def test_webp_vp8x_solo_coherente_es_ilegible(self):
        self.assertEqual(inspeccionar_original(webp_vp8x_only()).estado, "ilegible")

    def test_webp_rechaza_chunks_truncados_fuera_de_riff_y_padding(self):
        base = webp_vp8x_only()
        casos = [
            base[:-1],
            base[:4] + struct.pack("<I", 999) + base[8:],
            base + b"\x00",
        ]
        for datos in casos:
            self.assertEqual(inspeccionar_original(datos).estado, "ilegible")

    def test_webp_acepta_padding_impar_cero_en_riff_y_anmf(self):
        self.assertEqual(inspeccionar_original(webp_vp8l()).estado, "valida")
        self.assertEqual(inspeccionar_original(webp_anmf()).estado, "valida")

    def test_webp_rechaza_padding_impar_no_cero_en_riff_y_anmf(self):
        casos = [
            webp_vp8l(padding=b"\x01"),
            webp_anmf(subchunk_padding=b"\x01"),
        ]
        for datos in casos:
            self.assertEqual(inspeccionar_original(datos).estado, "ilegible")

    def test_webp_rechaza_padding_impar_ausente_en_riff_y_anmf(self):
        riff = webp_vp8l()[:-1]
        anmf_subchunk = webp_anmf(subchunk_padding=None)
        for datos in (riff, anmf_subchunk):
            self.assertEqual(inspeccionar_original(datos).estado, "ilegible")

    def test_jpeg_baseline_y_progresivo_requieren_scan_completo(self):
        for datos in (jpeg(), jpeg(progresivo=True), jpeg(payload=b"\x01\xff\x00\x02\xff\xd0\x03")):
            hecho = inspeccionar_original(datos)
            self.assertEqual(hecho.estado, "valida")
            self.assertEqual((hecho.ancho_px, hecho.alto_px), (8, 6))

    def test_jpeg_truncado_sin_sos_o_payload_es_ilegible(self):
        valido = jpeg()
        casos = [
            b"\xff\xd8" + valido[2:valido.index(b"\xff\xda")],
            b"\xff\xd8" + valido[2:valido.index(b"\xff\xda")] + b"\xff\xd9",
            jpeg(payload=b""),
            valido[:-2],
        ]
        for datos in casos:
            self.assertEqual(inspeccionar_original(datos).estado, "ilegible")

    def test_procedencia_por_fuente_es_conservadora(self):
        hechos = inspeccionar_evidencias(
            [png(), png(), png()], origenes_dato=["real", "real", "simulado"]
        )
        self.assertEqual([h.origen_dato for h in hechos], ["real", "real", "simulado"])


if __name__ == "__main__":
    unittest.main()
