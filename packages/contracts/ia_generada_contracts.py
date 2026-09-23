"""Validaciones puras y contrato SQL del bloque de IA generada en shadow (CA8).

Genera la migración forward-only 68 y su pgTAP 47.  La migración:

1. Reemplaza el CHECK vigente de ``antifraude.senales_antifraude.detalle`` por la
   versión vigente de ``senal_detalle.v1`` (CA8 añade solo campos seguros:
   ``servicio``, ``prompt_version`` y ``categorias_ia``).
2. Añade el validador semántico ``validar_ia_generada_shadow`` y envuelve
   ``registrar_evaluacion_corrida`` sobre la versión CA7 sin saltarse la
   validación de recaptura.

Ningún elemento de este módulo decide activación, umbrales ni ganador.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Mapping

from jsonschema import Draft202012Validator

from check_contracts import SCHEMAS, expand, pgtap, sql_literal


ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "supabase/migrations/20260919000700_68_ia_generada_shadow_contrato.sql"
SQL_TEST = ROOT / "supabase/tests/47_ia_generada_shadow_contrato.sql"
MIGRATION_V2 = ROOT / "supabase/migrations/20260922000400_80_ia_generada_v2_contrato.sql"
SQL_TEST_V2 = ROOT / "supabase/tests/58_ia_generada_v2_contrato.sql"
MAPPING = (
    "antifraude.senales_antifraude", "detalle", "senales_detalle_esquema",
    "senal_detalle.v1", "", "", True,
)

# CA10: each prompt text maps to exactly one declared revision. v1 is historical
# (decommissioned forward); v2 is the current contract. The exact per-version pin
# lives in the runtime (packages/pixelguard/.../perfil.py) and the v10 profile.
REVISION_V1 = "innti-dev+prompt:ia-generada.v1"
REVISION_V2 = "innti-dev+prompt:ia-generada.v2"
PROMPT_V1 = "ia-generada.v1"
PROMPT_V2 = "ia-generada.v2"
# CA8's migration 68 is a protected snapshot: it embeds the senal_detalle.v1 of
# its own lote. CA9 adds safe fields forward in migration 72, so both the
# migration render and its frozen detail come from the lote68 snapshot.
FROZEN_DETALLE = Path(__file__).parent / "congelados/lote68/senal_detalle.v1.json"

CORTES_REPORTE: tuple[float, ...] = (0.5,)
CAUSAS_NO_OFICIALIDAD = frozenset({
    "dataset_no_listo", "dataset_no_activo", "hash_no_coincide", "particion_no_test",
    "origen_no_real", "smoke_ausente", "autorizacion_ausente",
    "transferencia_no_cerrada", "resultado_obligatorio_ausente",
})

CANDIDATOS_AUTORIZADOS = ("innti-dev", "deepseek-v4-flash-vision-exp")


def _schema() -> dict[str, Any]:
    document = json.loads(FROZEN_DETALLE.read_text(encoding="utf-8"))
    return expand(document, document)


def _schema_vigente() -> dict[str, Any]:
    """Live senal_detalle.v1: CA9 replaces the constraint forward in migration 72."""
    document = json.loads((SCHEMAS / "senal_detalle.v1.json").read_text(encoding="utf-8"))
    return expand(document, document)


def _score_card_schema() -> dict[str, Any]:
    # Snapshot congelado de CA8: CA9 agrega campos forenses a score_card.v3 en su
    # propia migración forward (72); las migraciones 65/68 y sus pgTAP no mutan.
    document = json.loads(
        (Path(__file__).parent / "congelados/lote68/score_card.v3.json").read_text(encoding="utf-8")
    )
    return expand(document, document)


def _valid_detail() -> dict[str, Any]:
    return {
        "servicio": "innti-dev", "prompt_version": PROMPT_V2,
        "revision_modelo": REVISION_V2,
        "estado_detector": "evaluada", "causa": None, "modo": "shadow",
        "pipeline": "v10", "productor_id": "ia_generada_remota_shadow",
        "categorias_ia": ["ia_generada"], "duracion_ms": 1.0, "origen_dato": "real",
    }


def _pipeline_schema() -> dict[str, Any]:
    """Live pipeline.v1: CA10 replaces its CHECK forward in migration 80."""
    document = json.loads((SCHEMAS / "pipeline.v1.json").read_text(encoding="utf-8"))
    return expand(document, document)


def _pipeline_v10(*, revision: str = REVISION_V2) -> dict[str, Any]:
    """Valid v10 pipeline (recaptura + ia_generada + splicing) used by pgTAP 58."""
    return {
        "version": "v10",
        "etapas": ["integridad", "recaptura", "ia_generada", "splicing", "score"],
        "compuertas": {},
        "minimo_senales": 1,
        "familias_obligatorias": [],
        "recaptura": {
            "modo": "shadow",
            "revision_autorizada": "recaptura_fft_cpu.v1",
            "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
            "timeout_ms_por_evidencia": 500,
            "timeout_ms_corrida": 1500,
            "licencia_aprobada": True,
        },
        "ia_generada": {
            "modo": "shadow", "servicio": "innti-dev",
            "revision_autorizada": revision,
            "prompt_version": revision.split(":")[-1],
            "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
        },
        "splicing": {
            "modo": "shadow",
            "revision_autorizada": "331b8059c3f55efec1d9075de79dd153413f2061",
            "pesos_clave": "CAT_full_v2",
            "timeout_ms_por_evidencia": 150000, "timeout_ms_corrida": 450000,
            "indicador_agregacion": "percentil_99", "corte_localizacion": 0.5,
            "mapa_max_lado_px": 1024,
            "categorias_visibles": ["splicing", "copy_move"],
        },
    }


def render() -> str:
    literal = sql_literal(_schema())
    score_card_literal = sql_literal(_score_card_schema())
    return "\n".join([
        "-- Generated by packages/contracts/ia_generada_contracts.py.",
        "-- Forward-only correction: migrations 09, 26 and CA7 migrations 62-65 are protected snapshots.",
        "-- Adds CA8's safe senal_detalle fields and wraps the CA7 corrida writer.",
        "begin;", "",
        "-- senal_detalle.v1 vigente -> antifraude.senales_antifraude.detalle",
        "alter table antifraude.senales_antifraude drop constraint if exists senales_detalle_esquema;",
        f"alter table antifraude.senales_antifraude add constraint senales_detalle_esquema check (extensions.json_matches_schema({literal}, detalle::json));",
        "",
        "-- score_card.v3 vigente -> antifraude.scores.score_card (detalle anidado con campos CA8)",
        "alter table antifraude.scores drop constraint if exists scores_card_esquema;",
        f"alter table antifraude.scores add constraint scores_card_esquema check (extensions.json_matches_schema({score_card_literal}, score_card::json));",
        "",
        _validar_funcion(),
        "",
        _envoltura(),
        "", "commit;", "",
    ])


def render_v2() -> str:
    """Forward migration 80: IA generada validator at v2 and the refreshed pipeline CHECK."""
    literal = sql_literal(_pipeline_schema())
    return "\n".join([
        "-- Generated by packages/contracts/ia_generada_contracts.py.",
        "-- Forward-only correction: migrations 09, 26 and CA7/CA8 migrations 62-69 are protected snapshots.",
        "-- CA10 revises the IA generada validator to ia-generada.v2 and refreshes the pipeline CHECK.",
        "begin;", "",
        _validar_funcion(REVISION_V2),
        "",
        "-- pipeline.v1 vigente -> public.configuraciones.config_pipeline_esquema",
        "alter table public.configuraciones drop constraint if exists config_pipeline_esquema;",
        "alter table public.configuraciones add constraint config_pipeline_esquema check (",
        "  clave <> 'pipeline' or (",
        "    extensions.json_matches_schema(",
        f"      {literal},",
        "      valor::json",
        "    )",
        "    and (valor ->> 'version' is distinct from 'v6'",
        "         or jsonb_typeof(valor -> 'contexto_geotemporal') is not distinct from 'object')",
        "  )",
        ");",
        "", "commit;", "",
    ])


def _validar_funcion(revision: str = REVISION_V1) -> str:
    return _VALIDAR_FUNCION_TEMPLATE.replace("__REVISION__", revision)


_VALIDAR_FUNCION_TEMPLATE = """-- Semantic validation for the optional CA8 block.  JSON Schema closes the
-- shape in the evaluacion_corrida payload; this function closes officiality and
-- the closed candidate set before the corrida writer is allowed to insert.
create or replace function public.validar_ia_generada_shadow(p_corrida jsonb)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bloque jsonb := p_corrida #> '{resultados,ia_generada_shadow}';
  v_resultado jsonb;
  v_tp integer;
  v_tn integer;
  v_fp integer;
  v_fn integer;
  v_eval integer;
  v_ds_version text := p_corrida #>> '{dataset,version}';
  v_ds_hash text := p_corrida #>> '{dataset,hash}';
  v_estado jsonb;
  v_version_estado text;
  v_version_hash text;
begin
  if jsonb_typeof(v_bloque) is distinct from 'object' then
    raise exception using errcode = '22023',
      message = 'ia_generada_shadow_invalido: bloque ausente o no es objeto';
  end if;
  if v_bloque ->> 'modo' <> 'shadow'
     or v_bloque ->> 'servicio' <> 'innti-dev'
     or v_bloque ->> 'revision' <> '__REVISION__' then
    raise exception using errcode = '22023',
      message = 'ia_generada_shadow_invalido: servicio, revision o modo no autorizados';
  end if;
  if v_bloque ->> 'origen_dato' not in ('real', 'simulado') then
    raise exception using errcode = '22023',
      message = 'ia_generada_shadow_invalido: origen_dato invalido';
  end if;
  if jsonb_array_length(v_bloque -> 'resultados') = 0 then
    raise exception using errcode = '22023',
      message = 'ia_generada_shadow_invalido: sin resultados';
  end if;
  for v_resultado in select value from jsonb_array_elements(v_bloque -> 'resultados') loop
    if v_resultado ->> 'candidato' not in ('innti-dev', 'deepseek-v4-flash-vision-exp') then
      raise exception using errcode = '22023',
        message = 'ia_generada_shadow_invalido: candidato no autorizado';
    end if;
    v_tp := (v_resultado ->> 'tp')::integer;
    v_tn := (v_resultado ->> 'tn')::integer;
    v_fp := (v_resultado ->> 'fp')::integer;
    v_fn := (v_resultado ->> 'fn')::integer;
    if v_tp < 0 or v_tn < 0 or v_fp < 0 or v_fn < 0
       or (v_resultado ->> 'abstenciones')::integer < 0
       or (v_resultado ->> 'no_evaluables')::integer < 0
       or (v_resultado ->> 'fallos')::integer < 0
       or (v_resultado ->> 'costo_usd')::numeric < 0
       or (v_resultado ->> 'volumen_bytes')::integer < 0 then
      raise exception using errcode = '22023',
        message = 'ia_generada_shadow_invalido: conteos o costos invalidos';
    end if;
    if (v_resultado #>> '{latencias_ms,p50}')::numeric
       > (v_resultado #>> '{latencias_ms,p95}')::numeric then
      raise exception using errcode = '22023',
        message = 'ia_generada_shadow_invalido: p50 mayor que p95';
    end if;
    v_eval := v_tp + v_tn + v_fp + v_fn;
    if v_eval = 0
       and (v_resultado ->> 'abstenciones')::integer = 0
       and (v_resultado ->> 'no_evaluables')::integer = 0
       and (v_resultado ->> 'fallos')::integer = 0 then
      raise exception using errcode = '22023',
        message = 'ia_generada_shadow_invalido: resultado sin universo';
    end if;
  end loop;
  if v_bloque ->> 'oficialidad' = 'oficial' then
    select dv.estado::text, dv.dataset_hash,
           public.dataset_estado_corpus(dv.id)
      into v_version_estado, v_version_hash, v_estado
      from public.dataset_versiones dv
     where dv.clave = v_ds_version;
    if v_bloque ->> 'origen_dato' <> 'real'
       or v_ds_version is null or v_ds_hash is null
       or v_version_estado <> 'activo'
       or v_version_hash is distinct from v_ds_hash
       or jsonb_typeof(v_estado) is distinct from 'object'
       or v_estado ->> 'estado' <> 'listo'
       or coalesce(v_bloque -> 'causas_no_oficialidad', '[]'::jsonb) <> '[]'::jsonb then
      raise exception using errcode = '22023',
        message = 'ia_generada_shadow_invalido: oficialidad no respaldada por metadata';
    end if;
  end if;
end;
$$;
revoke all on function public.validar_ia_generada_shadow(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.validar_ia_generada_shadow(jsonb) to qtpillo_worker;"""


def _envoltura() -> str:
    return """-- Keep the CA7 wrapper (which already guards recaptura) and add the CA8 gate on
-- top.  This is forward-only and preserves ACL, idempotent writes and audit.
alter function public.registrar_evaluacion_corrida(jsonb)
  rename to registrar_evaluacion_corrida_ca7;
revoke all on function public.registrar_evaluacion_corrida_ca7(jsonb)
  from public, anon, authenticated, service_role;
create or replace function public.registrar_evaluacion_corrida(p_corrida jsonb)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_corrida #> '{resultados,ia_generada_shadow}' is not null then
    perform public.validar_ia_generada_shadow(p_corrida);
  end if;
  return public.registrar_evaluacion_corrida_ca7(p_corrida);
end;
$$;
revoke all on function public.registrar_evaluacion_corrida(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_evaluacion_corrida(jsonb)
  to authenticated, qtpillo_worker;"""


def render_test() -> str:
    literal = sql_literal(_schema_vigente())
    score_card_literal = sql_literal(_score_card_schema())
    valido = sql_literal(_valid_detail())
    con_extra = sql_literal({**_valid_detail(), "token": "secreto"})
    aserciones = [
        (
            "select is((select replace((regexp_match(pg_get_expr(conbin, conrelid), "
            "$re$json_matches_schema\\('((?:[^']|'')*)'::json$re$))[1], "
            "$q$''$q$, $q$'$q$)::jsonb from pg_constraint where "
            "conrelid='antifraude.senales_antifraude'::regclass and "
            "conname='senales_detalle_esquema'), "
            f"({literal})::jsonb, 'senales_detalle_esquema: senal_detalle.v1 vigente');"
        ),
        # El score_card de lote 68 está congelado: el CHECK vigente debe contenerlo
        # (jsonb @>), porque los CA posteriores solo amplían el contrato.
        (
            "select ok((select replace((regexp_match(pg_get_expr(conbin, conrelid), "
            "$re$json_matches_schema\\('((?:[^']|'')*)'::json$re$))[1], "
            "$q$''$q$, $q$'$q$)::jsonb from pg_constraint where "
            "conrelid='antifraude.scores'::regclass and "
            "conname='scores_card_esquema') @> "
            f"({score_card_literal})::jsonb, "
            "'scores_card_esquema: conserva el contrato CA8 (detalle anidado) y solo lo amplía');"
        ),
        "select ok(exists (select 1 from pg_constraint where conrelid='antifraude.senales_antifraude'::regclass and conname='senales_detalle_tam'), 'senales_detalle_tam se conserva');",
        "select ok(to_regprocedure('public.validar_ia_generada_shadow(jsonb)') is not null, 'validador CA8 presente');",
        "select ok(to_regprocedure('public.registrar_evaluacion_corrida(jsonb)') is not null, 'wrapper CA8 presente');",
        "select ok(to_regprocedure('public.registrar_evaluacion_corrida_ca7(jsonb)') is not null, 'wrapper CA7 conservado');",
        f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(extensions.json_matches_schema({literal}, {valido}), 'acepta detalle IA generada vigente') end;",
        f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(not extensions.json_matches_schema({literal}, {con_extra}), 'rechaza campos extra en el detalle') end;",
    ]
    return pgtap(47, "contrato vigente de IA generada shadow",
                 "Cubre la migracion forward 68 y la whitelist cerrada senal_detalle.v1",
                 "lote 68",
                 "el CHECK vigente coincide con senal_detalle.v1, conserva el limite de tamano y "
                 "los wrappers CA7/CA8 conviven sin saltarse la validacion de recaptura",
                 aserciones)


def render_test_v2() -> str:
    literal = sql_literal(_pipeline_schema())
    valido = sql_literal(_pipeline_v10())
    desconocido = sql_literal(_pipeline_v10(revision="innti-dev+prompt:ia-generada.v9"))
    sin_splicing = _pipeline_v10()
    del sin_splicing["splicing"]
    sin_splicing_literal = sql_literal(sin_splicing)
    aserciones = [
        (
            "select is((select replace((regexp_match(pg_get_expr(conbin, conrelid), "
            "$re$json_matches_schema\\('((?:[^']|'')*)'::json$re$))[1], "
            "$q$''$q$, $q$'$q$)::jsonb from pg_constraint where "
            "conrelid='public.configuraciones'::regclass and "
            "conname='config_pipeline_esquema'), "
            f"({literal})::jsonb, 'config_pipeline_esquema: pipeline.v1 vigente (enum v1/v2)');"
        ),
        "select ok(to_regprocedure('public.validar_ia_generada_shadow(jsonb)') is not null, 'validador IA generada v2 presente');",
        "select ok(to_regprocedure('public.registrar_evaluacion_corrida(jsonb)') is not null, 'wrapper de corrida presente');",
        f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(extensions.json_matches_schema({literal}, {valido}), 'acepta pipeline v10 con ia_generada v2') end;",
        f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(not extensions.json_matches_schema({literal}, {desconocido}), 'rechaza una revision de prompt desconocida') end;",
        f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(not extensions.json_matches_schema({literal}, {sin_splicing_literal}), 'rechaza un pipeline v10 sin splicing') end;",
    ]
    return pgtap(58, "contrato vigente de IA generada v2",
                 "Cubre la migracion forward 80: validador v2 y CHECK del pipeline con enum v1/v2",
                 "lote 80",
                 "el CHECK del pipeline coincide con pipeline.v1.json vigente (enum v1/v2 y clausula "
                 "v10) y el validador de IA generada acepta v2 y rechaza revisiones desconocidas",
                 aserciones)


def check(write: bool = False) -> None:
    document = _schema()
    Draft202012Validator.check_schema(document)
    Draft202012Validator(document).validate(_valid_detail())
    assert not Draft202012Validator(document).is_valid(
        {**_valid_detail(), "token": "secreto"}
    )
    pipeline = _pipeline_schema()
    Draft202012Validator.check_schema(pipeline)
    assert Draft202012Validator(pipeline).is_valid(_pipeline_v10())
    assert not Draft202012Validator(pipeline).is_valid(
        _pipeline_v10(revision="innti-dev+prompt:ia-generada.v9")
    )
    if write:
        MIGRATION.write_text(render(), encoding="utf-8", newline="\n")
        SQL_TEST.write_text(render_test(), encoding="utf-8", newline="\n")
        MIGRATION_V2.write_text(render_v2(), encoding="utf-8", newline="\n")
        SQL_TEST_V2.write_text(render_test_v2(), encoding="utf-8", newline="\n")
    assert MIGRATION.exists(), f"{MIGRATION.name}: missing; run ia_generada_contracts.py --write"
    assert SQL_TEST.exists(), f"{SQL_TEST.name}: missing; run ia_generada_contracts.py --write"
    assert MIGRATION_V2.exists(), f"{MIGRATION_V2.name}: missing; run ia_generada_contracts.py --write"
    assert SQL_TEST_V2.exists(), f"{SQL_TEST_V2.name}: missing; run ia_generada_contracts.py --write"
    assert MIGRATION.read_text(encoding="utf-8") == render(), "migration 68 contract drift"
    assert SQL_TEST.read_text(encoding="utf-8") == render_test(), "pgTAP 47 contract drift"
    assert MIGRATION_V2.read_text(encoding="utf-8") == render_v2(), "migration 80 contract drift"
    assert SQL_TEST_V2.read_text(encoding="utf-8") == render_test_v2(), "pgTAP 58 contract drift"


def validar_ia_generada_shadow(payload: Mapping[str, Any]) -> list[str]:
    """Retorna errores saneados; no incluye IDs, rutas ni bytes en mensajes."""
    errores: list[str] = []
    if not isinstance(payload, Mapping):
        return ["payload_no_objeto"]
    esquema = json.loads((SCHEMAS / "evaluacion_corrida.v1.json").read_text(encoding="utf-8"))
    validadores = Draft202012Validator(expand(esquema, esquema))
    errores.extend(sorted(error.json_path for error in validadores.iter_errors(dict(payload))))
    bloque = payload.get("resultados", {}).get("ia_generada_shadow")
    if bloque is None:
        return errores
    if not isinstance(bloque, Mapping):
        return sorted(set(errores + ["bloque_no_objeto"]))
    if bloque.get("servicio") != "innti-dev" or bloque.get("revision") != REVISION_V2:
        errores.append("servicio_no_autorizado")
    if bloque.get("modo") != "shadow":
        errores.append("modo_no_shadow")
    resultados = bloque.get("resultados")
    if not isinstance(resultados, list) or not resultados:
        errores.append("sin_resultados")
        return sorted(set(errores))
    for resultado in resultados:
        if not isinstance(resultado, Mapping):
            errores.append("resultado_no_objeto")
            continue
        if resultado.get("candidato") not in CANDIDATOS_AUTORIZADOS:
            errores.append("candidato_no_autorizado")
        latencias = resultado.get("latencias_ms", {})
        if isinstance(latencias, Mapping) and "p50" in latencias and "p95" in latencias:
            if float(latencias["p50"]) > float(latencias["p95"]):
                errores.append("latencias_incoherentes")
        if float(resultado.get("costo_usd", 0.0)) < 0 or int(resultado.get("volumen_bytes", 0)) < 0:
            errores.append("costo_o_volumen_invalido")
    if bloque.get("oficialidad") == "oficial":
        if bloque.get("origen_dato") != "real" or bloque.get("causas_no_oficialidad"):
            errores.append("oficialidad_no_respaldada")
    return sorted(set(errores))


def es_oficial(*, dataset_listo: bool, dataset_activo: bool, hash_coincide: bool,
               particion: str, origen_dato: str, servicio: str,
               smoke_vigente: bool, autorizacion_vigente: bool,
               transferencias_cerradas: bool) -> bool:
    return all((
        dataset_listo, dataset_activo, hash_coincide, particion == "test",
        origen_dato == "real", servicio == "innti-dev", smoke_vigente,
        autorizacion_vigente, transferencias_cerradas,
    ))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    check(args.write)
    print("OK: ia_generada senal_detalle.v1; migration 68/80 and pgTAP 47/58 are canonical")


__all__ = [
    "CAUSAS_NO_OFICIALIDAD",
    "CANDIDATOS_AUTORIZADOS",
    "MAPPING",
    "MIGRATION",
    "MIGRATION_V2",
    "PROMPT_V1",
    "PROMPT_V2",
    "REVISION_V1",
    "REVISION_V2",
    "SQL_TEST",
    "SQL_TEST_V2",
    "check",
    "es_oficial",
    "render",
    "render_test",
    "render_test_v2",
    "render_v2",
    "validar_ia_generada_shadow",
]


if __name__ == "__main__":
    main()
