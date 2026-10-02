"""Genera modelos Pydantic desde JSON Schema; --check nunca modifica la salida.

Cada modelo raíz hereda `qtpillo_contratos.base.ContratoValidado`, que valida el dato crudo contra
el JSON Schema embebido en `_esquemas.py` (jsonschema 2020-12 con verificación de formatos). Así el
contrato completo (`if`/`then`, `anyOf` con `null`, formatos, `additionalProperties`) rige en Python
sin editar los modelos a mano. `base.py`, `_esquemas.py` y `__init__.py` son salida del generador.
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from jsonschema import Draft202012Validator

RAIZ = Path(__file__).resolve().parents[1]
PAQUETE = 'qtpillo_contratos'
PUBLICADOS_PY = (
    'problema.v1', 'recibo_original.v1', 'reporte_creado.v1', 'url_evidencia.v1',
    'decision_solicitud.v1', 'decision_registrada.v1', 'verificacion_expediente.v1',
    'ingesta_reporte.v1', 'ingesta_clip.v1', 'recibo_clip_original.v1', 'limites_clip.v1',
    'evaluacion_corrida.v1', 'contexto_reporte.v1',
    'expediente_integracion.v1', 'listado_reportes.v1', 'estadisticas_integracion.v1', 'decision_integracion.v1',
    'aviso_decision.v1',
    'escenario_integracion.v1', 'integracion_demo.v1', 'metadatos_captura.v1',
    'metricas_operacion.v1', 'estadisticas_publicas.v1', 'eventos_uso.v1', 'metricas_uso.v1',
    'asistente_consulta.v1', 'asistente_evento.v1',
    'territorios_geojson.v1', 'mapa_territorial.v1', 'detalle_territorial.v1', 'resumen_territorial.v1',
    'metricas_evaluacion_continua.v1', 'metricas_impacto.v1',
    'voz_solicitud.v1', 'voz_estado.v1',
    'metricas_retroalimentacion.v1', 'casos_parecidos.v1',
    'neurocnt_casos_referencia.v1', 'metricas_concordancia_evaluador.v1',
    'caso_entrenamiento.v1', 'manifiesto_entrenamiento.v1',
    'oauth_transaccion.v1',
    'ficha_integrada.v1',
)
CABECERA = '"""GENERADO por generar_py.py; editar los JSON Schema, no estos modelos."""'
MAX_ERRORES = 5

BASE_PY = f'''{CABECERA}
from __future__ import annotations

from collections.abc import Mapping
from functools import cache
from typing import Any
from urllib.parse import urlparse

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import ValidationError as ErrorDeEsquema
from pydantic import BaseModel, ConfigDict, model_validator
from pydantic_core import to_jsonable_python

from ._esquemas import ESQUEMAS

MAX_ERRORES = {MAX_ERRORES}
FORMAT_CHECKER = FormatChecker()


@FORMAT_CHECKER.checks('uri')
def _uri(value: Any) -> bool:
    if not isinstance(value, str) or any(char.isspace() for char in value):
        return False
    parsed = urlparse(value)
    return bool(parsed.scheme and (parsed.netloc or parsed.scheme in {'mailto', 'urn'}))


@cache
def validador(clave: str) -> Draft202012Validator:
    """Validador 2020-12 del contrato `clave` con verificación de formatos (uuid, date-time, date, uri)."""
    return Draft202012Validator(ESQUEMAS[clave], format_checker=FORMAT_CHECKER)


def ruta(error: ErrorDeEsquema) -> str:
    """Ruta del dato que falla, sin su valor: `$` para la raíz, `$/evidencias/0/mime` para un elemento."""
    return '$' + ''.join(f'/{{parte}}' for parte in error.absolute_path)


def describir(errores: list[ErrorDeEsquema]) -> str:
    """Mensaje con la ruta y la palabra clave incumplida de cada error; nunca el valor rechazado."""
    partes = [f"{{ruta(error)}}: no cumple '{{error.validator}}'" for error in errores[:MAX_ERRORES]]
    if len(errores) > MAX_ERRORES:
        partes.append(f'y {{len(errores) - MAX_ERRORES}} más')
    return '; '.join(partes)


def _json_compatible(datos: Any) -> Any:
    """Copia del dato con modelos anidados, UUID y fechas ya serializados, como los recibiría un cliente JSON."""
    if isinstance(datos, BaseModel):
        return datos.model_dump(mode='json', exclude_unset=True)
    if isinstance(datos, Mapping):
        return {{clave: _json_compatible(valor) for clave, valor in datos.items()}}
    if isinstance(datos, (list, tuple)):
        return [_json_compatible(valor) for valor in datos]
    return to_jsonable_python(datos, fallback=lambda valor: valor)


class ContratoValidado(BaseModel):
    """Base de los modelos generados.

    El modelo raíz de cada contrato (clave `<módulo>.<Clase>` en `ESQUEMAS`) valida el dato crudo contra su
    JSON Schema antes de la validación de campos de Pydantic; los modelos anidados y los `RootModel` quedan
    exentos porque su clave no está en `ESQUEMAS`. Los errores llevan solo ruta y palabra clave, y
    `hide_input_in_errors` evita que Pydantic repita el dato rechazado en el texto del `ValidationError`.
    """

    model_config = ConfigDict(hide_input_in_errors=True)

    @model_validator(mode='before')
    @classmethod
    def _validar_contrato_canonico(cls, datos: Any) -> Any:
        clave = f'{{cls.__module__}}.{{cls.__qualname__}}'
        if clave not in ESQUEMAS or not isinstance(datos, Mapping):
            return datos
        errores = sorted(validador(clave).iter_errors(_json_compatible(datos)),
                         key=lambda error: (error.json_path, str(error.validator)))
        if errores:
            raise ValueError(describir(errores))
        return datos
'''


def nombre_modulo(nombre: str) -> str:
    return nombre.replace('.', '_')


def nombre_clase(modulo: str) -> str:
    return ''.join(parte.capitalize() for parte in modulo.split('_'))


def _referencias(nodo) -> list[str]:
    if isinstance(nodo, dict):
        propias = [nodo['$ref']] if isinstance(nodo.get('$ref'), str) else []
        return propias + [r for valor in nodo.values() for r in _referencias(valor)]
    if isinstance(nodo, list):
        return [r for valor in nodo for r in _referencias(valor)]
    return []


def esquema_publicado(nombre: str) -> dict:
    """Esquema canónico verificado: 2020-12 válido y sin `$ref` a otro archivo (se inlinaría antes de publicar)."""
    esquema = json.loads((RAIZ / 'schemas' / f'{nombre}.json').read_text(encoding='utf-8'))
    externas = sorted({r for r in _referencias(esquema) if not r.startswith('#')})
    if externas:
        raise RuntimeError(f'{nombre}: $ref a otro archivo sin inlinar: {", ".join(externas)}')
    Draft202012Validator.check_schema(esquema)
    return esquema


def modulo_esquemas(esquemas: dict[str, dict]) -> str:
    """`_esquemas.py`: el JSON literal de cada contrato (claves ordenadas) y `ESQUEMAS` indexado por `<módulo>.<Clase>`."""
    lineas = [CABECERA, 'import json', '', '_TEXTOS = {']
    for clave, esquema in esquemas.items():
        texto = json.dumps(esquema, sort_keys=True, ensure_ascii=False, indent=2)
        if '"""' in texto or texto.endswith('\\'):
            raise RuntimeError(f'{clave}: el JSON no puede embeberse como literal raw')
        lineas.append(f"    '{clave}': r\"\"\"{texto}\"\"\",")
    lineas += ['}', '',
               'ESQUEMAS: dict[str, dict] = {clave: json.loads(texto) for clave, texto in _TEXTOS.items()}', '']
    return '\n'.join(lineas)


def generar(salida: Path) -> dict[str, str]:
    archivos = {'base.py': BASE_PY}
    esquemas = {}
    exportaciones = [CABECERA,
                     'from ._esquemas import ESQUEMAS as ESQUEMAS',
                     'from .base import ContratoValidado as ContratoValidado']
    for nombre in PUBLICADOS_PY:
        modulo = nombre_modulo(nombre)
        clase = nombre_clase(modulo)
        esquemas[f'{PAQUETE}.{modulo}.{clase}'] = esquema_publicado(nombre)
        destino = salida / f'{modulo}.py'
        comando = [sys.executable, '-m', 'datamodel_code_generator',
                   '--input', f'{nombre}.json', '--input-file-type', 'jsonschema',
                   '--output', str(destino), '--output-model-type', 'pydantic_v2.BaseModel',
                   '--class-name', clase, '--disable-timestamp', '--use-standard-collections',
                   '--field-constraints', '--target-python-version', '3.13',
                   '--extra-fields', 'forbid', '--enum-field-as-literal', 'all',
                   '--formatters', 'builtin', '--base-class', f'{PAQUETE}.base.ContratoValidado',
                   '--type-mappings', 'uuid=string', 'date-time=string', 'date=string', 'uri=string']
        resultado = subprocess.run(comando, cwd=RAIZ / 'schemas', capture_output=True, text=True)
        if resultado.returncode:
            raise RuntimeError(f'{nombre}: {resultado.stderr.strip()}')
        archivos[destino.name] = destino.read_text(encoding='utf-8')
        exportaciones.append(f'from .{modulo} import {clase} as {clase}')
    archivos['_esquemas.py'] = modulo_esquemas(esquemas)
    archivos['__init__.py'] = '\n'.join(exportaciones) + '\n'
    return archivos


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument('--write', action='store_true')
    modo.add_argument('--check', action='store_true')
    parser.add_argument('--salida', type=Path, default=RAIZ / 'generated/py' / PAQUETE)
    args = parser.parse_args()
    with TemporaryDirectory(prefix='qtpillo-contratos-') as temporal:
        archivos = generar(Path(temporal))
    if args.write:
        args.salida.mkdir(parents=True, exist_ok=True)
        for nombre, contenido in archivos.items():
            (args.salida / nombre).write_text(contenido, encoding='utf-8', newline='\n')
    diferencias = [nombre for nombre, contenido in archivos.items()
                   if not (args.salida / nombre).is_file()
                   or (args.salida / nombre).read_text(encoding='utf-8') != contenido]
    diferencias += sorted(p.name for p in args.salida.glob('*.py') if p.name not in archivos)
    if diferencias:
        print('Deriva Pydantic: ' + ', '.join(diferencias), file=sys.stderr)
        return 1
    print(f'Pydantic: {len(PUBLICADOS_PY)} modelos canónicos sin deriva')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
