"""Contrato SQL de retroalimentacion_solicitud.v1: la copia literal que valida registrar_retroalimentacion (lote 140).

La migración del lote 140 (tabla retroalimentaciones, inmutabilidad, retención, RPC de registro y de lectura) se escribe a
mano porque lleva mucho más que el contrato. Este módulo vigila la parte contractual: la llamada
extensions.json_matches_schema(<literal>, p_solicitud::json) de public.registrar_retroalimentacion es copia exacta
del esquema expandido de schemas/retroalimentacion_solicitud.v1.json, el esquema no usa palabras clave que
pg_jsonschema no aplique (DA-37) y los ejemplos válido e inválido se comportan igual en 2020-12 y en draft-7.

La migración incluye además public.retroalimentacion_solicitud_valida(jsonb), una réplica en SQL del mismo
esquema que decide donde pg_jsonschema no existe (el arnés). CASOS es la tabla de casos que comparten esta
comprobación en Python y la prueba pgTAP: cada uno con lo que el esquema decide; la prueba pgTAP comprueba que la
réplica decide lo mismo.

    python packages/contracts/retroalimentacion_contracts.py --check
    python packages/contracts/retroalimentacion_contracts.py --write     # solo antes de aplicar el lote 140
    python packages/contracts/retroalimentacion_contracts.py --literal

Después de aplicar el lote 140 en el remoto, un cambio del esquema exige una migración correctiva nueva.
"""
import argparse
import copy
import json
from pathlib import Path

from jsonschema import Draft7Validator, Draft202012Validator

from check_contracts import ROOT, SCHEMAS, expand, incompatibilidades_pg_jsonschema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
NOMBRE = "retroalimentacion_solicitud.v1"
PATRON = "*_retroalimentacion_validador.sql"
MARCADOR = "__LITERAL_RETROALIMENTACION_SOLICITUD__"
ARGUMENTO = "p_solicitud::json"

U = "11111111-1111-4111-8111-111111111111"
V = "22222222-2222-4222-8222-222222222222"


def base(**cambios):
    solicitud = {"version": 1, "reporte_id": U, "campo": "placa", "objetivo_tipo": "vehiculo", "objetivo_id": V,
                 "objetivo_clave": None, "objetivo_evidencia_id": None, "veredicto": "incorrecto",
                 "valor_corregido": {"placa": "ABC12D"}, "comentario": None, "reemplaza_id": None}
    solicitud.update(cambios)
    return solicitud


def _sin(clave):
    solicitud = base()
    solicitud.pop(clave)
    return solicitud


# (etiqueta, solicitud, el esquema la acepta)
CASOS = [
    ("placa corregida", base(), True),
    ("placa ilegible", base(valor_corregido={"ilegible": True}), True),
    ("placa correcta sin valor", base(veredicto="correcto", valor_corregido=None), True),
    ("tipo declarado", base(campo="tipo_vehiculo", objetivo_tipo="reporte", objetivo_id=None, objetivo_clave="declarado",
                            valor_corregido={"tipo": "moto"}), True),
    ("infraccion parcial", base(campo="infraccion", objetivo_tipo="clasificacion", veredicto="parcial",
                                valor_corregido={"codigo": "C.24", "literal": "e"}), True),
    ("senal sin valor", base(campo="senal", objetivo_tipo="senal", objetivo_clave="moire", objetivo_evidencia_id=U,
                             valor_corregido=None), True),
    ("contexto via", base(campo="contexto", objetivo_tipo="reporte", objetivo_id=None, objetivo_clave="via",
                          valor_corregido=None), True),
    ("otro con comentario", base(campo="otro", objetivo_tipo="reporte", objetivo_id=None, veredicto="no_evaluable",
                                 valor_corregido=None, comentario="Falta una foto del frente."), True),
    ("hecho indeterminado", base(campo="hecho_visual", objetivo_tipo="hecho", valor_corregido={"indeterminado": True}),
     True),
    ("autenticidad", base(campo="evaluacion_autenticidad", objetivo_tipo="score",
                          valor_corregido={"autenticidad": "manipulada"}), True),
    ("valor_sistema no se admite", {**base(), "valor_sistema": None}, False),
    ("fuente no se admite", {**base(), "fuente": "ocr"}, False),
    ("falta comentario", _sin("comentario"), False),
    ("version 2", base(version=2), False),
    ("uuid en mayusculas", base(reporte_id="AAAAAAAA-1111-4111-8111-111111111111"), False),
    ("placa en minusculas", base(valor_corregido={"placa": "abc12d"}), False),
    ("incorrecto sin valor", base(valor_corregido=None), False),
    ("correcto con valor", base(veredicto="correcto"), False),
    ("placa sobre un score", base(objetivo_tipo="score"), False),
    ("valor de otro campo", base(valor_corregido={"tipo": "moto"}), False),
    ("senal sin evidencia", base(campo="senal", objetivo_tipo="senal", objetivo_clave="moire", valor_corregido=None),
     False),
    ("vehiculo con clave", base(objetivo_clave="declarado"), False),
    ("otro sin comentario", base(campo="otro", objetivo_tipo="reporte", objetivo_id=None, veredicto="no_evaluable",
                                 valor_corregido=None), False),
    ("contexto con clave ajena", base(campo="contexto", objetivo_tipo="reporte", objetivo_id=None,
                                      objetivo_clave="declarado", valor_corregido=None), False),
    ("tipo parcial", base(campo="tipo_vehiculo", veredicto="parcial", valor_corregido={"tipo": "moto"}), False),
    ("comentario de 501", base(comentario="x" * 501), False),
]


def cargar():
    return json.loads((SCHEMAS / f"{NOMBRE}.json").read_text(encoding="utf-8"))


def esquema():
    documento = cargar()
    return expand(documento, documento)


def literal():
    return sql_literal(esquema())


def llamada():
    """Fragmento exacto que la migración del lote 140 debe contener."""
    return f"extensions.json_matches_schema({literal()}, {ARGUMENTO})"


def migraciones():
    return sorted(MIGRATIONS.glob(PATRON))


def presente():
    return len(migraciones()) == 1


def ejemplo(tipo):
    return json.loads((EXAMPLES / f"{NOMBRE}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores():
    """2020-12 sobre el documento (Python, web) y draft-7 sobre el expandido (pg_jsonschema, DA-37)."""
    return [Draft202012Validator(cargar()), Draft7Validator(esquema())]


def check_esquema():
    assert incompatibilidades_pg_jsonschema(esquema()) == [], f"{NOMBRE}: palabras clave sin soporte en pg_jsonschema"
    for validador in validadores():
        validador.validate(ejemplo("valido"))
        assert not validador.is_valid(ejemplo("invalido")), f"{NOMBRE}: el ejemplo inválido pasa"
        for etiqueta, solicitud, aceptada in CASOS:
            assert validador.is_valid(copy.deepcopy(solicitud)) == aceptada, f"{NOMBRE}: caso «{etiqueta}»"


def _reemplazar(texto):
    """Sustituye el marcador o la copia anterior del literal por la vigente."""
    if MARCADOR in texto:
        return texto.replace(MARCADOR, literal(), 1)
    inicio = texto.index("extensions.json_matches_schema('") + len("extensions.json_matches_schema(")
    fin = texto.index(f"::json, {ARGUMENTO})", inicio) + len("::json")
    return texto[:inicio] + literal() + texto[fin:]


def check(write=False):
    check_esquema()
    encontradas = migraciones()
    assert len(encontradas) == 1, f"retroalimentación: se esperaba una migración {PATRON}, hay {len(encontradas)}"
    ruta = encontradas[0]
    texto = ruta.read_text(encoding="utf-8")
    if write:
        nuevo = _reemplazar(texto)
        if nuevo != texto:
            ruta.write_text(nuevo, encoding="utf-8", newline="\n")
            texto = nuevo
    assert MARCADOR not in texto, f"{ruta.name}: falta el literal; ejecutar retroalimentacion_contracts.py --write"
    assert texto.count(llamada()) == 1, f"{ruta.name}: la validación no es copia exacta de {NOMBRE}"
    assert texto.count("extensions.json_matches_schema(") == 1, f"{ruta.name}: se esperaba una sola validación JSON"


def casos_sql():
    """CASOS como filas SQL (etiqueta, solicitud jsonb, aceptada) para comparar la réplica en pgTAP."""
    filas = []
    for etiqueta, solicitud, aceptada in CASOS:
        valor = json.dumps(solicitud, ensure_ascii=False, separators=(",", ":")).replace("'", "''")
        filas.append(f"  ('{etiqueta}', '{valor}'::jsonb, {str(aceptada).lower()})")
    return "(values\n" + ",\n".join(filas) + "\n) as caso(etiqueta, solicitud, aceptada)"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true", help="copia el literal en la migración del lote 140 (antes de aplicarla)")
    parser.add_argument("--literal", action="store_true", help="imprime la llamada SQL con el literal")
    parser.add_argument("--casos-sql", action="store_true", help="imprime CASOS como filas SQL para la prueba pgTAP")
    args = parser.parse_args()
    if args.literal:
        print(llamada())
        return
    if args.casos_sql:
        print(casos_sql())
        return
    check(write=args.write)
    print(f"OK: {NOMBRE}; la validación de la migración de retroalimentación es copia exacta")


if __name__ == "__main__":
    main()
