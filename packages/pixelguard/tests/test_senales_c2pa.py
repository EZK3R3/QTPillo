"""Tests del evaluador puro de C2PA (Task 5 CA3)."""

import pytest

from qtpillo_pixelguard.contratos import HechosC2PA
from qtpillo_pixelguard.senales.c2pa import evaluar_c2pa


class TestEvaluarC2PA:
    """Tests del evaluador de C2PA."""

    def test_happy_path_presente_valido(self):
        """Manifiesto presente y válido → c2pa_valida=true."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="Adobe",
            claim_generator="c2pa/1.0",
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        assert len(mediciones) == 1
        assert mediciones[0]["clave"] == "c2pa_valida"
        assert mediciones[0]["valor_bool"] is True
        assert mediciones[0]["estado"] == "evaluada"
        assert mediciones[0]["detalle"]["presente"] is True
        assert mediciones[0]["detalle"]["valida"] is True

    def test_ausente_neutral_no_penaliza(self):
        """Manifiesto ausente → omitida (dato_ausente); no penaliza como falsedad.

        CA-robustez-bucle-live: el contrato de la base exige `valor_bool` para una
        booleana evaluada, así que una ausencia de manifiesto no puede persistirse
        como evaluada. Se emite `omitida` con motivo, alineado con `evaluar_exif`.
        """
        hechos = HechosC2PA(
            presente=False,
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)

        assert len(mediciones) == 1
        assert mediciones[0]["valor_bool"] is None
        assert mediciones[0]["estado"] == "omitida"
        assert mediciones[0]["detalle"]["presente"] is False
        # Importante: ausencia NO penaliza como falsedad
        assert mediciones[0]["motivo_omision"] == "dato_ausente"

    def test_presente_sin_veredicto_no_llega_al_evaluador(self):
        """El contrato de hechos impide una booleana presente sin valor."""
        with pytest.raises(ValueError):
            HechosC2PA(presente=True, valida=None, origen_dato="real")

    @pytest.mark.parametrize("hechos", [
        {"presente": False, "origen_dato": "real"},
        {"presente": True, "valida": True, "origen_dato": "real"},
        {"presente": True, "valida": False, "origen_dato": "real"},
    ])
    def test_coherente_con_el_trigger_de_la_base(self, hechos):
        """Espejo de senales_antifraude_coherente: booleana evaluada ⇔ valor_bool presente."""
        medicion = evaluar_c2pa(hechos)[0]
        if medicion["estado"] == "evaluada":
            assert medicion["valor_bool"] is not None
            assert medicion["motivo_omision"] is None
        else:
            assert medicion["valor_bool"] is None
            assert medicion["motivo_omision"] is not None

    def test_presente_invalido(self):
        """Manifiesto presente e inválido → c2pa_valida=false."""
        hechos = HechosC2PA(
            presente=True,
            valida=False,
            emisor="Unknown",
            nota="firma inválida",
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        assert mediciones[0]["valor_bool"] is False
        assert mediciones[0]["estado"] == "evaluada"

    def test_verificador_falla(self):
        """Error del verificador → estado fallida."""
        hechos = HechosC2PA(
            estado_verificacion="fallida",
            presente=False,
            valida=None,
            nota="Error: verificador no disponible",
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        assert mediciones[0]["valor_bool"] is None
        assert mediciones[0]["estado"] == "fallida"
        assert mediciones[0]["motivo_omision"] == "recurso_no_accesible"
        assert mediciones[0]["detalle"]["no_evaluable"] is True

    def test_detalle_cerrado(self):
        """Detalle solo contiene campos seguros."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="Adobe",
            claim_generator="c2pa/1.0",
            fuente="local",
            confianza=0.95,
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        detalle = mediciones[0]["detalle"]
        claves_permitidas = {
            "origen_dato", "presente", "valida", "emisor",
            "claim_generator", "fuente", "nota", "confianza", "no_evaluable"
        }
        for clave in detalle:
            assert clave in claves_permitidas

    def test_no_contiene_manifiesto_completo(self):
        """Detalle no contiene manifiesto completo ni certificados."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="Adobe",
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        detalle_str = str(mediciones[0]["detalle"])
        assert "manifiesto" not in detalle_str.lower()
        assert "certificado" not in detalle_str.lower()
        assert "private_key" not in detalle_str.lower()

    def test_detalle_max_4kb(self):
        """Detalle no supera 4KB."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="Adobe",
            claim_generator="c2pa/1.0",
            nota="x" * 200,  # Nota máxima permitida
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        import json
        detalle_json = json.dumps(mediciones[0]["detalle"])
        assert len(detalle_json.encode("utf-8")) <= 4096

    def test_emisor_largo_se_trunca(self):
        """Emisor largo se trunca a 100 chars."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="A" * 150,
            origen_dato="real",
        )
        mediciones = evaluar_c2pa(hechos)
        
        emisor = mediciones[0]["detalle"].get("emisor", "")
        assert len(emisor) <= 100

    def test_simulado_vs_real(self):
        """origen_dato se preserva en el detalle."""
        hechos_real = HechosC2PA(presente=False, origen_dato="real")
        hechos_sim = HechosC2PA(presente=False, origen_dato="simulado")
        
        med_real = evaluar_c2pa(hechos_real)[0]
        med_sim = evaluar_c2pa(hechos_sim)[0]
        
        assert med_real["detalle"]["origen_dato"] == "real"
        assert med_sim["detalle"]["origen_dato"] == "simulado"
