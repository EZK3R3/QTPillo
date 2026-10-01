"""Contratos SQL del lote 123: la entrada de la evaluación NeuroCNT v1, v2 o v3 y el interruptor de casos de referencia.

La migración 123 (identidad del evaluador a prompt v3, clave de configuración, lector del worker y métricas de
concordancia) se escribe a mano. Este módulo vigila sus dos copias literales:

- neurocnt_evaluacion_entrada_esquema en public.evaluaciones_normativas.entrada_canonica: la unión exacta de las
  generaciones v1, v2 y v3 de neurocnt_solicitud_evaluacion_normativa expandidas; las evaluaciones históricas siguen
  validando por su generación y las nuevas entran como v3 (con o sin casos_referencia);
- config_neurocnt_casos_referencia_esquema en public.configuraciones.valor para la clave neurocnt_casos_referencia:
  copia de neurocnt_casos_referencia.v1.

También comprueba el lint de pg_jsonschema y los ejemplos válido e inválido en 2020-12 y draft-7.

    python packages/contracts/neurocnt_v3_contracts.py --check
    python packages/contracts/neurocnt_v3_contracts.py --write     # solo antes de aplicar el lote 123
    python packages/contracts/neurocnt_v3_contracts.py --literal

Después de aplicar el lote 123 en el remoto, un cambio de cualquiera de los dos esquemas exige una migración
correctiva nueva.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft7Validator, Draft202012Validator

from check_contracts import ROOT, SCHEMAS, expand, incompatibilidades_pg_jsonschema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
PATRON = "*_neurocnt_casos_referencia.sql"
GENERACIONES = ("neurocnt_solicitud_evaluacion_normativa.v1", "neurocnt_solicitud_evaluacion_normativa.v2",
                "neurocnt_solicitud_evaluacion_normativa.v3")
V3 = GENERACIONES[2]
CONFIG = "neurocnt_casos_referencia.v1"
MARCADORES = {"__CHECK_ENTRADA__": "entrada", "__CHECK_CONFIG__": "config"}


def _expandido(nombre):
    documento = json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))
    return expand(documento, documento)


def union():
    """Esquema del CHECK de entrada: exactamente una de las tres generaciones de la solicitud."""
    return {"anyOf": [_expandido(nombre) for nombre in GENERACIONES]}


def linea_entrada():
    return ("alter table public.evaluaciones_normativas add constraint neurocnt_evaluacion_entrada_esquema check "
            f"(entrada_canonica is null or extensions.json_matches_schema({sql_literal(union())}, entrada_canonica::json));")


def linea_config():
    return ("alter table public.configuraciones add constraint config_neurocnt_casos_referencia_esquema check "
            f"(clave <> 'neurocnt_casos_referencia' or extensions.json_matches_schema({sql_literal(_expandido(CONFIG))}, valor::json));")


def lineas():
    return {"entrada": linea_entrada(), "config": linea_config()}


def migraciones():
    return sorted(MIGRATIONS.glob(PATRON))


def presente():
    return len(migraciones()) == 1


def ejemplo(nombre, tipo):
    return json.loads((EXAMPLES / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def check_esquemas():
    entrada = union()
    config = _expandido(CONFIG)
    assert incompatibilidades_pg_jsonschema(entrada) == [], "neurocnt_evaluacion_entrada_esquema"
    assert incompatibilidades_pg_jsonschema(config) == [], "config_neurocnt_casos_referencia_esquema"
    for validador in (Draft202012Validator(entrada), Draft7Validator(entrada)):
        validador.validate(ejemplo(V3, "valido"))
        assert not validador.is_valid(ejemplo(V3, "invalido")), f"{V3}: el ejemplo inválido pasa la unión"
        assert not validador.is_valid(None), "la unión acepta JSON null"
    for validador in (Draft202012Validator(config), Draft7Validator(config)):
        validador.validate(ejemplo(CONFIG, "valido"))
        validador.validate({"schema_version": CONFIG, "habilitado": True, "max_casos": 3})
        assert not validador.is_valid(ejemplo(CONFIG, "invalido")), f"{CONFIG}: el ejemplo inválido pasa"


def _reemplazar(texto):
    """Pone cada línea vigente en lugar de su marcador o de la línea que la precedía."""
    for marcador, clave in MARCADORES.items():
        nueva = lineas()[clave]
        if marcador in texto:
            texto = texto.replace(marcador, nueva, 1)
            continue
        prefijo = nueva[: nueva.index(" check (") + len(" check (")]
        inicio = texto.index(prefijo)
        fin = texto.index("::json));", inicio) + len("::json));")
        texto = texto[:inicio] + nueva + texto[fin:]
    return texto


def check(write=False):
    check_esquemas()
    encontradas = migraciones()
    assert len(encontradas) == 1, f"casos de referencia: se esperaba una migración {PATRON}, hay {len(encontradas)}"
    ruta = encontradas[0]
    texto = ruta.read_text(encoding="utf-8")
    if write:
        nuevo = _reemplazar(texto)
        if nuevo != texto:
            ruta.write_text(nuevo, encoding="utf-8", newline="\n")
            texto = nuevo
    filas = texto.splitlines()
    for marcador in MARCADORES:
        assert marcador not in texto, f"{ruta.name}: falta un literal; ejecutar neurocnt_v3_contracts.py --write"
    for clave, linea in lineas().items():
        assert linea in filas, f"{ruta.name}: el CHECK {clave} no es copia exacta del esquema"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true", help="copia los literales en la migración 123 (antes de aplicarla)")
    parser.add_argument("--literal", action="store_true", help="imprime las dos líneas SQL")
    args = parser.parse_args()
    if args.literal:
        print("\n".join(lineas().values()))
        return
    check(write=args.write)
    print("OK: casos de referencia; CHECK de entrada v1-v2-v3 y de neurocnt_casos_referencia.v1 exactos")


if __name__ == "__main__":
    main()
