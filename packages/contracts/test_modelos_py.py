"""Los consumidores Python deben aplicar el contrato, además de poder importarlo."""
import importlib
import inspect
import json
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

RAIZ = Path(__file__).parent
sys.path.insert(0, str(RAIZ / 'generated/py'))
NOMBRES = ('problema', 'recibo_original', 'reporte_creado', 'url_evidencia',
           'decision_solicitud', 'decision_registrada', 'verificacion_expediente',
           'ingesta_reporte', 'evaluacion_corrida', 'expediente_integracion', 'listado_reportes',
           'estadisticas_integracion', 'decision_integracion', 'metricas_operacion', 'estadisticas_publicas',
           'eventos_uso', 'metricas_uso', 'asistente_consulta', 'asistente_evento', 'voz_solicitud', 'voz_estado',
           'oauth_transaccion')
UUID_VALIDO = '10000000-0000-4000-8000-000000000001'


def modelo(nombre):
    modulo = importlib.import_module(f'qtpillo_contratos.{nombre}_v1')
    return getattr(modulo, ''.join(p.capitalize() for p in f'{nombre}_v1'.split('_')))


def ejemplo(nombre):
    return json.loads((RAIZ / 'examples' / f'{nombre}.v1.valido.json').read_text(encoding='utf-8'))['value']


def rechazo(nombre, datos) -> str:
    with pytest.raises(ValidationError) as exc:
        modelo(nombre).model_validate(datos)
    return str(exc.value)


@pytest.mark.parametrize('nombre', NOMBRES)
def test_modelo_acepta_ejemplo_y_rechaza_campo_ajeno(nombre):
    instancia = modelo(nombre).model_validate(ejemplo(nombre))
    modelo(nombre).model_validate_json(instancia.model_dump_json(exclude_unset=True))
    with pytest.raises(ValidationError):
        modelo(nombre).model_validate({**ejemplo(nombre), 'autor_email': 'privado@example.test'})


@pytest.mark.parametrize('accion,campo,valor', [
    ('aprobar', 'codigo_confirmado', 'C.02'),
    ('rechazar', 'categoria_motivo', 'fraude_sospechado'),
    ('devolver', 'categoria_motivo', 'evidencia_insuficiente'),
    ('marcar_duplicado', 'reporte_duplicado_de', UUID_VALIDO),
])
def test_modelo_decision_aplica_condiciones_del_schema(accion, campo, valor):
    base = {'accion': accion, 'motivo': 'Motivo suficiente de prueba'}
    for invalido in (base, {**base, campo: None}):
        with pytest.raises(ValidationError):
            modelo('decision_solicitud').model_validate(invalido)
    modelo('decision_solicitud').model_validate({**base, campo: valor})


@pytest.mark.parametrize('nombre', NOMBRES)
def test_modelo_raiz_esta_registrado_y_los_anidados_quedan_exentos(nombre):
    from qtpillo_contratos import ESQUEMAS, ContratoValidado
    raiz = modelo(nombre)
    assert issubclass(raiz, ContratoValidado)
    assert f'{raiz.__module__}.{raiz.__qualname__}' in ESQUEMAS
    modulo = importlib.import_module(raiz.__module__)
    anidados = [clase for _, clase in inspect.getmembers(modulo, inspect.isclass)
                if clase.__module__ == modulo.__name__ and clase is not raiz]
    assert all(f'{clase.__module__}.{clase.__qualname__}' not in ESQUEMAS for clase in anidados)
    assert ESQUEMAS[f'{raiz.__module__}.{raiz.__qualname__}'] == json.loads(
        (RAIZ / 'schemas' / f'{nombre}.v1.json').read_text(encoding='utf-8'))


@pytest.mark.parametrize('accion', ['marcar_duplicado', 'aprobar'])
def test_modelo_decision_valida_formato_uuid(accion):
    datos = {'accion': accion, 'motivo': 'Motivo suficiente de prueba', 'codigo_confirmado': 'C.02',
             'reporte_duplicado_de': 'no-es-uuid'}
    mensaje = rechazo('decision_solicitud', datos)
    assert '$/reporte_duplicado_de' in mensaje
    assert 'no-es-uuid' not in mensaje
    modelo('decision_solicitud').model_validate({**datos, 'reporte_duplicado_de': UUID_VALIDO})


def test_modelo_recibo_valida_formato_date_time_sin_repetir_el_valor():
    mensaje = rechazo('recibo_original', {**ejemplo('recibo_original'), 'expira_en': '2026-13-45'})
    assert "$/expira_en: no cumple 'format'" in mensaje
    assert '2026-13-45' not in mensaje


def test_modelo_url_evidencia_valida_formato_uri():
    mensaje = rechazo('url_evidencia', {**ejemplo('url_evidencia'), 'url': 'no es una uri'})
    assert "$/url: no cumple 'format'" in mensaje
    assert 'no es una uri' not in mensaje


def test_modelo_verificacion_acepta_instante_de_confirmacion_del_sello_del_sql():
    datos = {**ejemplo('verificacion_expediente'),
             'sellos': [{'proveedor': 'opentimestamps', 'estado': 'confirmado',
                         'hash_sellado': 'a' * 64, 'confirmado_en': '2026-09-15T12:00:00+00:00'}]}
    instancia = modelo('verificacion_expediente').model_validate(datos)
    assert modelo('verificacion_expediente').model_validate_json(instancia.model_dump_json(exclude_unset=True)) == instancia


def test_mensaje_lleva_ruta_y_palabra_clave_sin_el_dato_rechazado():
    base = {'accion': 'aprobar', 'motivo': 'Motivo secreto de prueba 4242'}
    mensaje = rechazo('decision_solicitud', {**base, 'codigo_confirmado': None})
    assert "$/codigo_confirmado: no cumple 'type'" in mensaje
    assert 'Motivo secreto' not in mensaje and '4242' not in mensaje and 'None' not in mensaje.split('For further')[0]
    mensaje = rechazo('decision_solicitud', base)
    assert "$: no cumple 'required'" in mensaje


def test_mensaje_acota_a_cinco_errores():
    mensaje = rechazo('problema', {'type': 'x', 'title': '', 'status': 1, 'code': 'A', 'detail': '',
                                   'instance': '', 'ajeno_1': 1, 'ajeno_2': 2})
    assert mensaje.count('no cumple') == 5
    assert 'y 3 más' in mensaje


def test_modelo_acepta_modelos_anidados_ya_construidos():
    from qtpillo_contratos.problema_v1 import Errore
    problema = modelo('problema')(type='https://qtpillo.quipux.com/problemas/validacion', title='Cuerpo inválido',
                                  status=422, code='validacion',
                                  errores=[Errore(ruta='$/codigo_confirmado', mensaje="no cumple 'type'")])
    assert problema.model_dump(exclude_unset=True)['errores'] == [{'ruta': '$/codigo_confirmado', 'mensaje': "no cumple 'type'"}]
    mensaje = rechazo('problema', {**problema.model_dump(exclude_unset=True),
                                   'errores': [Errore(ruta='$/x', mensaje='m')] * 21})
    assert "$/errores: no cumple 'maxItems'" in mensaje
