"""El arnés solo ejecuta como superusuario un pgTAP cuyo archivo coincide con el SHA-256 fijado en run.sh."""
import hashlib
import re
import unittest
from pathlib import Path

HARNESS = Path(__file__).resolve().parent
RUN_SH = (HARNESS / "run.sh").read_text(encoding="utf-8")


def _valor(nombre: str) -> str:
    coincidencia = re.search(rf"^{nombre}=(\S+)$", RUN_SH, re.MULTILINE)
    if coincidencia is None:
        raise AssertionError(f"run.sh no fija {nombre}")
    return coincidencia.group(1)


class PgtapIntegridadTests(unittest.TestCase):
    def test_fija_version_y_sha256(self):
        self.assertRegex(_valor("PGTAP_VERSION"), r"^\d+\.\d+\.\d+$")
        self.assertRegex(_valor("PGTAP_ZIP_SHA256"), r"^[0-9a-f]{64}$")

    def test_verifica_el_hash_antes_de_descomprimir_y_cargar(self):
        verificacion = RUN_SH.index('!= "$PGTAP_ZIP_SHA256" ]; then\n      rm -f "$PGTAP_ZIP.tmp"')
        descompresion = RUN_SH.index("unzip -o -q pgtap.zip")
        carga = RUN_SH.index('-f "$PGTAP_SQL" >/dev/null')
        self.assertLess(verificacion, descompresion)
        self.assertLess(descompresion, carga)

    def test_la_descarga_va_a_un_temporal_hasta_verificarse(self):
        self.assertIn('-o "$PGTAP_ZIP.tmp"', RUN_SH)
        self.assertIn('mv "$PGTAP_ZIP.tmp" "$PGTAP_ZIP"', RUN_SH)
        self.assertNotIn('-o "$CACHE/pgtap.zip"', RUN_SH)

    def test_la_cache_local_coincide_con_el_hash_fijado(self):
        zip_local = HARNESS / ".cache" / "pgtap.zip"
        if not zip_local.is_file():
            self.skipTest("sin caché local de pgTAP (la primera corrida con --tests la descarga y verifica)")
        self.assertEqual(hashlib.sha256(zip_local.read_bytes()).hexdigest(), _valor("PGTAP_ZIP_SHA256"))


if __name__ == "__main__":
    unittest.main()
