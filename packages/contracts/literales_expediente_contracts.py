"""Copias literales de los contratos del expediente del validador en sus migraciones y pruebas pgTAP (lotes 140-145).

Las migraciones 140 a 145 y sus pruebas pgTAP copian el esquema expandido (sin `$ref`) de varios contratos para
validarlos con `extensions.json_matches_schema` en Supabase. Este módulo busca cada copia de nivel superior (un literal
SQL que empieza por el `$schema` y el `$id` del contrato) y exige que sea igual, como JSON, al esquema expandido de
`schemas/`. Un esquema que cambia sin recopiar la migración o la prueba rompe `--check`; `--write` reescribe las copias
de las pruebas pgTAP con el expandido vigente (las migraciones aplicadas no se reescriben: un cambio exige otra
migración correctiva).

    python packages/contracts/literales_expediente_contracts.py --check
    python packages/contracts/literales_expediente_contracts.py --write     # solo pruebas pgTAP 140-145

La copia de `retroalimentacion_solicitud.v1` en la migración 140 la vigila además `retroalimentacion_contracts.py`.
"""
import argparse
import json
import re
from pathlib import Path

from check_contracts import ROOT, SCHEMAS, expand

MIGRACIONES = ROOT / "supabase/migrations"
PRUEBAS = ROOT / "supabase/tests"
# patrón del archivo → contratos que debe copiar (los lotes 140-145 del change reto1-expediente-validador)
ESPERADOS = {
    (MIGRACIONES, "*_140_retroalimentacion_validador.sql"): ("retroalimentacion_solicitud.v1",),
    (MIGRACIONES, "*_145_neurocnt_casos_referencia.sql"): ("neurocnt_casos_referencia.v1",),
    (PRUEBAS, "141_metricas_retroalimentacion.sql"): ("metricas_retroalimentacion.v1",),
    (PRUEBAS, "142_casos_parecidos.sql"): ("casos_parecidos.v1",),
    (PRUEBAS, "143_aviso_v4_exclusion_entrenamiento.sql"): ("preferencia_entrenamiento.v1",),
    (PRUEBAS, "144_exportacion_entrenamiento.sql"): ("caso_entrenamiento.v1",),
    (PRUEBAS, "145_neurocnt_casos_referencia.sql"): ("metricas_concordancia_evaluador.v1",),
}
LITERAL = re.compile(
    r"'(?P<json>\{\"\$schema\":\"https://json-schema\.org/draft/2020-12/schema\","
    r"\"\$id\":\"https://qtpillo\.quipux\.com/schemas/(?P<nombre>[a-z0-9_.]+)\.json\"(?:[^']|'')*)'")


def expandido(nombre):
    documento = json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))
    return expand(documento, documento)


def texto_sql(nombre):
    """Contenido del literal SQL (sin comillas ni `::json`) que una copia exacta debe llevar."""
    return json.dumps(expandido(nombre), ensure_ascii=False, separators=(",", ":")).replace("'", "''")


def copias(texto):
    """(nombre, json copiado, inicio, fin) de cada copia de nivel superior del archivo."""
    for m in LITERAL.finditer(texto):
        yield m.group("nombre"), json.loads(m.group("json").replace("''", "'")), m.start("json"), m.end("json")


def archivos():
    for (carpeta, patron), nombres in ESPERADOS.items():
        encontrados = sorted(carpeta.glob(patron))
        assert len(encontrados) <= 1, f"más de un archivo {patron}: {[p.name for p in encontrados]}"
        yield (encontrados[0] if encontrados else None), patron, nombres


def check():
    """Lista de problemas (vacía si todas las copias son exactas) y resumen."""
    problemas, revisadas, pendientes = [], 0, []
    for ruta, patron, nombres in archivos():
        if ruta is None:
            pendientes.append(patron)
            continue
        texto = ruta.read_text(encoding="utf-8")
        por_nombre = {}
        for nombre, valor, inicio, _ in copias(texto):
            por_nombre.setdefault(nombre, []).append((valor, texto.count("\n", 0, inicio) + 1))
        for nombre in nombres:
            if nombre not in por_nombre:
                problemas.append(f"{ruta.name}: no copia {nombre}")
                continue
            for valor, linea in por_nombre[nombre]:
                revisadas += 1
                if valor != expandido(nombre):
                    problemas.append(f"{ruta.name}:{linea}: la copia de {nombre} no es el esquema expandido vigente")
    resumen = f"{revisadas} copias revisadas" + (f"; pendientes: {', '.join(pendientes)}" if pendientes else "")
    return problemas, resumen


def write():
    """Reescribe con el expandido vigente las copias de las pruebas pgTAP (nunca las migraciones)."""
    reescritas = 0
    for ruta, _, nombres in archivos():
        if ruta is None or ruta.parent != PRUEBAS:
            continue
        texto = ruta.read_text(encoding="utf-8")
        partes, cursor = [], 0
        for nombre, valor, inicio, fin in copias(texto):
            if nombre in nombres and valor != expandido(nombre):
                partes += [texto[cursor:inicio], texto_sql(nombre)]
                cursor = fin
                reescritas += 1
        if partes:
            ruta.write_text("".join(partes) + texto[cursor:], encoding="utf-8", newline="\n")
    return reescritas


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--check", action="store_true")
    modo.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if args.write:
        print(f"copias reescritas en las pruebas pgTAP: {write()}")
    problemas, resumen = check()
    if problemas:
        raise SystemExit("Deriva de copias literales:\n" + "\n".join(problemas))
    print(f"OK: copias literales de los lotes 140-145 exactas ({resumen})")


if __name__ == "__main__":
    main()
