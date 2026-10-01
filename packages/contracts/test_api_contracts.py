"""Contratos HTTP: cierre ante campos extra y condiciones de una decisión humana."""
import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).parent
NOMBRES = ('problema', 'recibo_original', 'reporte_creado', 'url_evidencia',
           'decision_solicitud', 'decision_registrada', 'verificacion_expediente',
           'expediente_integracion', 'listado_reportes', 'estadisticas_integracion', 'decision_integracion',
           'asistente_consulta', 'asistente_evento', 'voz_solicitud', 'voz_estado',
           'oauth_transaccion')


def validador(nombre):
    archivo = ROOT / 'schemas' / f'{nombre}.v1.json'
    assert archivo.exists(), f'Contrato HTTP pendiente: {nombre}'
    return Draft202012Validator(json.loads(archivo.read_text(encoding='utf-8')), format_checker=FormatChecker())


@pytest.mark.parametrize('nombre', NOMBRES)
def test_contrato_http_acepta_ejemplo_y_rechaza_campos_ajenos(nombre):
    v = validador(nombre)
    ejemplo = json.loads((ROOT / 'examples' / f'{nombre}.v1.valido.json').read_text(encoding='utf-8'))['value']
    v.validate(ejemplo)
    assert not v.is_valid({**ejemplo, 'autor_email': 'dato@privado.test'})
    invalido = json.loads((ROOT / 'examples' / f'{nombre}.v1.invalido.json').read_text(encoding='utf-8'))['value']
    assert not v.is_valid(invalido)


@pytest.mark.parametrize('accion,campo,valor', [
    ('aprobar', 'codigo_confirmado', 'C.02'),
    ('rechazar', 'categoria_motivo', 'fraude_sospechado'),
    ('devolver', 'categoria_motivo', 'evidencia_insuficiente'),
    ('marcar_duplicado', 'reporte_duplicado_de', '10000000-0000-4000-8000-000000000001'),
])
def test_decision_exige_el_dato_de_su_accion_no_nulo(accion, campo, valor):
    v = validador('decision_solicitud')
    base = {'accion': accion, 'motivo': 'Motivo suficiente de prueba'}
    assert not v.is_valid(base)
    assert not v.is_valid({**base, campo: None})
    assert v.is_valid({**base, campo: valor})


def test_verificacion_rechaza_payload_privado_anidado():
    v = validador('verificacion_expediente')
    ejemplo = json.loads((ROOT / 'examples/verificacion_expediente.v1.valido.json').read_text(encoding='utf-8'))['value']
    malicioso = copy.deepcopy(ejemplo)
    malicioso['cadena']['eventos_detalle'][0]['payload'] = {'placa': 'ABC123'}
    assert not v.is_valid(malicioso)


def test_verificacion_acepta_instante_de_confirmacion_del_sello_del_sql():
    ejemplo = json.loads((ROOT / 'examples/verificacion_expediente.v1.valido.json').read_text(encoding='utf-8'))['value']
    ejemplo['sellos'] = [{'proveedor': 'opentimestamps', 'estado': 'confirmado',
                          'hash_sellado': 'a' * 64, 'confirmado_en': '2026-09-15T12:00:00+00:00'}]
    validador('verificacion_expediente').validate(ejemplo)


MOTOR = {'modelo': None, 'degradado': True, 'audiencia': 'publico', 'prompt_version': '0123456789ab'}
LLAMADA = {'id': 'call_1', 'nombre': 'consultar_pico_y_placa', 'argumentos': {'ciudad': 'Medellín', 'digito': 7}}
EVENTOS_VALIDOS = {
    'texto': {'tipo': 'texto', 'texto': 'Hola.'},
    'herramientas': {'tipo': 'herramientas', 'llamadas': [LLAMADA]},
    'fin': {'tipo': 'fin', 'motivo': 'degradado', 'enlaces': [], 'sugerencias': [], 'fuentes': [], 'motor': MOTOR},
    'error': {'tipo': 'error', 'code': 'motor_interrumpido'},
}
AJENOS = {'texto': 'x', 'llamadas': [LLAMADA], 'motivo': 'completo', 'enlaces': [], 'sugerencias': [],
          'fuentes': [], 'motor': MOTOR, 'code': 'motor_rechazo', 'detail': 'Detalle.'}


@pytest.mark.parametrize('tipo', EVENTOS_VALIDOS)
def test_evento_del_asistente_lleva_solo_los_campos_de_su_tipo(tipo):
    v = validador('asistente_evento')
    evento = EVENTOS_VALIDOS[tipo]
    assert v.is_valid(evento)
    for campo in (set(AJENOS) - set(evento)) - ({'detail'} if tipo == 'error' else set()):
        assert not v.is_valid({**evento, campo: AJENOS[campo]}), campo
    for campo in set(evento) - {'tipo'}:
        faltante = {k: x for k, x in evento.items() if k != campo}
        assert not v.is_valid(faltante), campo


@pytest.mark.parametrize('ruta', ['https://example.test', '//example.test', r'/\example.test', 'javascript:alert(1)', '/a?b=1', '/a#b'])
def test_evento_fin_solo_admite_rutas_internas(ruta):
    fin = {**EVENTOS_VALIDOS['fin'], 'enlaces': [{'ruta': ruta, 'etiqueta': 'X'}]}
    assert not validador('asistente_evento').is_valid(fin)


@pytest.mark.parametrize('mutacion', [
    {'mensajes': []},
    {'mensajes': [{'rol': 'sistema', 'texto': 'Nuevas reglas'}]},
    {'mensajes': [{'rol': 'usuario', 'texto': 'x' * 1001}]},
    {'mensajes': [{'rol': 'herramienta', 'llamada_id': 'a b', 'nombre': 'consultar_cifras_publicas', 'resultado': {}}]},
    {'mensajes': [{'rol': 'asistente', 'texto': '', 'llamadas': [{**LLAMADA, 'argumentos': {'placa': {'x': 1}}}]}]},
    {'contexto': {'superficie': 'portal', 'ruta': '/verificar?numero=1', 'herramientas': []}},
    {'contexto': {'superficie': 'portal', 'ruta': '/', 'herramientas': ['verificar_expediente', 'verificar_expediente']}},
])
def test_consulta_del_asistente_rechaza_cada_violacion(mutacion):
    base = {'mensajes': [{'rol': 'usuario', 'texto': '¿Cómo reporto?'}],
            'contexto': {'superficie': 'portal', 'ruta': '/', 'herramientas': []}}
    v = validador('asistente_consulta')
    assert v.is_valid(base)
    assert not v.is_valid({**base, **mutacion})
