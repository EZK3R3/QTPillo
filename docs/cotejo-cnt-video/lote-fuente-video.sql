-- =============================================================================
-- QTPillo · allowlist normativa · lote de alta de fuentes (video)
-- CA-catalogo-infracciones-video · plan Engram #7810 (T4)
-- Evidencia: docs/cotejo-cnt-video/README.md §2
-- =============================================================================
-- Uso (administración técnica, base real):
--   psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt-video/lote-fuente-video.sql
--
-- Qué hace: da de alta TRES fuentes institucionales por public.publicar_fuente_normativa(jsonb).
-- Cada alta NACE activa=false, verificada=false (contrato del lote 82); la activación y
-- verificación es una OPERACIÓN SEPARADA (ver lote-fuente-activacion-video.sql).
-- Los payloads embebidos son idénticos a docs/cotejo-cnt-video/lote-fuente-video.json.
--
-- COMPUERTA SEPARADA: este lote NO carga corpus y NO sustituye a publicar_corpus_cnt.
-- `simulada=false` (fuentes reales, no de prueba).
-- =============================================================================
\set ON_ERROR_STOP on

begin;
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin_uuid', 'role', 'authenticated')::text, true);
set local role authenticated;

-- Fuente primaria: Res. 3027/2010 (codificación oficial de infracciones).
select public.publicar_fuente_normativa($f$
{
    "op": "insertar",
    "fuente": {
        "tipo": "resolucion",
        "titulo": "Resolución 3027 de 2010, Ministerio de Transporte",
        "dominio": "www.alcaldiabogota.gov.co",
        "url_base": "https://www.alcaldiabogota.gov.co/sisjur/normas/",
        "referencia_oficial": "SISJUR i=40067 (SUIN 30038669); D.O. 47784 del 28-jul-2010",
        "jurisdiccion": "nacional",
        "vigente_desde": "2010-07-28",
        "simulada": false
    }
}
$f$::jsonb) as fuente_res_3027;

-- Ley de base: Ley 769/2002 (Código Nacional de Tránsito).
select public.publicar_fuente_normativa($f$
{
    "op": "insertar",
    "fuente": {
        "tipo": "ley",
        "titulo": "Ley 769 de 2002, Código Nacional de Tránsito Terrestre",
        "dominio": "www.funcionpublica.gov.co",
        "url_base": "https://www.funcionpublica.gov.co/eva/gestornormativo/",
        "referencia_oficial": "Función Pública i=5557; D.O. 44893 del 07-ago-2002",
        "jurisdiccion": "nacional",
        "vigente_desde": "2002-11-08",
        "simulada": false
    }
}
$f$::jsonb) as fuente_ley_769;

-- Contraste de vigencia: Resolución Única Compilatoria 20223040045295 de 2022.
select public.publicar_fuente_normativa($f$
{
    "op": "insertar",
    "fuente": {
        "tipo": "resolucion",
        "titulo": "Resolución 20223040045295 de 2022, Ministerio de Transporte (Resolución Única Compilatoria en materia de Tránsito)",
        "dominio": "www.alcaldiabogota.gov.co",
        "url_base": "https://www.alcaldiabogota.gov.co/sisjur/normas/",
        "referencia_oficial": "SISJUR i=154169; D.O. 52.135 del 23-ago-2022",
        "jurisdiccion": "nacional",
        "vigente_desde": "2022-08-04",
        "simulada": false
    }
}
$f$::jsonb) as fuente_compilatoria_2022;

commit;
