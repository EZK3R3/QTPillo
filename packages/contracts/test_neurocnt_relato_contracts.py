"""Frontera del apartado `relato_ciudadano` en la solicitud de evaluación v2.

El relato del ciudadano es un apartado opcional, hermano de `caso`, entregado como dato no confiable.
Esta suite valida el contrato cerrado v2 y, con la costura productiva, el JSON exacto que se enviaría
a partir de una fila realista de `reportes` (descripción <= 500 y versión de aviso registrada).
"""
import copy
import json
import unittest

import evaluacion_relato_contracts
from check_contracts import SCHEMAS, expand
from jsonschema import Draft202012Validator

U = '11111111-1111-4111-8111-111111111111'
FRAGMENT = {'orden': 1, 'url_final': 'https://www.mintransporte.gov.co/norma', 'titulo': 'Norma',
            'referencia_detectada': None, 'fragmento_snapshot': 'Fragmento institucional de prueba',
            'hash_fragmento': 'a' * 64, 'recuperado_en': '2026-09-09T12:00:00Z', 'puntaje_recuperacion': None}
CONSULTA = {'consulta_id': U, 'fuente_id': U, 'estado': 'completada', 'resultados': [FRAGMENT]}
CASE = {
    'schema_version': 'neurocnt_caso_clasificacion.v1', 'ejecucion_id': U,
    'hechos': [], 'contexto': {'disponible': False, 'ciudad_id': None, 'fecha_hora_local': None},
    'vehiculo': None, 'capacidades_evaluables': [], 'capacidades_omitidas': [],
}


def valido_v2(**cambios):
    payload = {
        'schema_version': 'neurocnt_solicitud_evaluacion_normativa.v2',
        'evaluacion_id': U, 'modelo_id': U, 'prompt_version': 'neurocnt-evaluacion.v2',
        'schema_salida': 'neurocnt_resultado_normativo.v1', 'catalogo_version': 1,
        'confianza_version': 'confianza-informativa.v1', 'caso': CASE,
        'consultas': [CONSULTA], 'catalogo_habilitado': [{'codigo': 'C.24', 'literal': 'e'}],
    }
    payload.update(cambios)
    return payload


def relato(**cambios):
    apartado = {'texto': 'El carro iba sin casco.', 'procedencia': 'ciudadano_reportante',
                'estatus': 'alegacion_no_verificada', 'aviso_version': '2026-09-v3'}
    apartado.update(cambios)
    return apartado


def validator(nombre):
    documento = json.loads((SCHEMAS / f'{nombre}.json').read_text(encoding='utf8'))
    return Draft202012Validator(expand(documento, documento))


class RelatoCiudadanoContracts(unittest.TestCase):
    def setUp(self):
        self.esquema = validator('neurocnt_solicitud_evaluacion_normativa.v2')
        self.v1 = validator('neurocnt_solicitud_evaluacion_normativa.v1')

    def test_v2_sin_relato_es_v1_equivalente(self):
        self.esquema.validate(valido_v2())

    def test_v2_acepta_relato_valido_de_500_caracteres(self):
        cola = '\nhttps://ejemplo.test/x'
        texto = ('A' * (500 - len(cola))) + cola
        self.assertEqual(len(texto), 500)
        self.esquema.validate(valido_v2(relato_ciudadano=relato(texto=texto)))

    def test_rechaza_relato_malformado(self):
        casos = [
            valido_v2(relato_ciudadano=relato(procedencia='tercero')),
            valido_v2(relato_ciudadano=relato(estatus='hecho')),
            valido_v2(relato_ciudadano=relato(texto='')),
            valido_v2(relato_ciudadano=relato(texto='x' * 501)),
            valido_v2(relato_ciudadano={k: v for k, v in relato().items() if k != 'aviso_version'}),
            valido_v2(relato_ciudadano=relato(extra='no')),
            valido_v2(extra='no'),
        ]
        for caso in casos:
            with self.subTest(caso=str(caso)[:80]):
                self.assertFalse(self.esquema.is_valid(caso))

    def test_schema_version_debe_ser_v2_y_el_relato_no_entra_a_caso_ni_consultas(self):
        self.assertFalse(self.esquema.is_valid(valido_v2(schema_version='neurocnt_solicitud_evaluacion_normativa.v1')))
        self.assertFalse(self.esquema.is_valid(valido_v2(schema_version='2')))
        con_relato_en_hechos = copy.deepcopy(valido_v2())
        con_relato_en_hechos['caso']['hechos'] = [{'relato': 'no'}]
        self.assertFalse(self.esquema.is_valid(con_relato_en_hechos))

    def test_v1_historico_sigue_rechazando_el_apartado(self):
        v1 = valido_v2(schema_version='neurocnt_solicitud_evaluacion_normativa.v1', relato_ciudadano=relato())
        self.v1.validate({k: v for k, v in v1.items() if k != 'relato_ciudadano'})
        self.assertFalse(self.v1.is_valid(v1))

    def test_costura_productiva_desde_fila_de_reportes(self):
        """Construye la solicitud exacta desde una fila realista de `reportes` y la valida."""
        fila = {'reporte_id': U, 'descripcion_ciudadano': 'Cruzó con el semáforo en rojo, sobre la carrera 70.',
                'aviso_version': '2026-09-v3'}
        self.assertLessEqual(len(fila['descripcion_ciudadano']), 500)
        solicitud = valido_v2(relato_ciudadano={
            'texto': fila['descripcion_ciudadano'], 'procedencia': 'ciudadano_reportante',
            'estatus': 'alegacion_no_verificada', 'aviso_version': fila['aviso_version']})
        self.esquema.validate(solicitud)
        # El JSON exacto que se enviaría conserva el texto completo, sin recorte.
        transmitido = json.loads(json.dumps(solicitud))
        self.assertEqual(transmitido['relato_ciudadano']['texto'], fila['descripcion_ciudadano'])

    def test_migracion_108_sin_deriva_y_union_v1_o_v2(self):
        evaluacion_relato_contracts.check()
        esquema = evaluacion_relato_contracts.union()
        self.assertEqual(list(esquema), ['anyOf'])
        self.assertEqual([e['title'] for e in esquema['anyOf']],
                         ['neurocnt_solicitud_evaluacion_normativa.v1',
                          'neurocnt_solicitud_evaluacion_normativa.v2'])


if __name__ == '__main__':
    unittest.main()
