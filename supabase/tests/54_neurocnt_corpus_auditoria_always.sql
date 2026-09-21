-- =============================================================================
-- QTPillo · test 54 · auditoría universal del corpus CNT (lote 76)
-- Corrige CA-neurocnt-corpus-mecanismo (ciclo de corrección 1, bloqueante 2):
-- los triggers de auditoría del corpus deben quedar ENABLE ALWAYS, de modo que
-- ninguna escritura efectiva quede sin auditar en ningún camino, tampoco bajo
-- session_replication_role='replica' (donde un trigger normal no dispara).
-- =============================================================================
begin;
select * from no_plan();

-- ── 1. Habilitación ALWAYS de los cuatro triggers del corpus ────────────────
select is(
  (select t.tgenabled::text
     from pg_catalog.pg_trigger t
     join pg_catalog.pg_class c on c.oid = t.tgrelid
    where c.relname = 'infracciones' and t.tgname = 'trg_corpus_cnt_auditar'),
  'A', 'la auditoria de infracciones es ENABLE ALWAYS');
select is(
  (select t.tgenabled::text
     from pg_catalog.pg_trigger t
     join pg_catalog.pg_class c on c.oid = t.tgrelid
    where c.relname = 'infraccion_literales' and t.tgname = 'trg_corpus_cnt_auditar'),
  'A', 'la auditoria de literales es ENABLE ALWAYS');
select is(
  (select count(*)::int
     from pg_catalog.pg_trigger t
     join pg_catalog.pg_class c on c.oid = t.tgrelid
    where c.relname in ('infracciones', 'infraccion_literales')
      and t.tgname like 'trg_corpus_cnt%' and t.tgenabled = 'A'),
  4, 'los cuatro triggers del corpus (guardia y auditoria) son ENABLE ALWAYS');

-- ── 2. Una escritura efectiva bajo modo replica deja auditoría ──────────────
-- En session_replication_role='replica' solo disparan los triggers ALWAYS; es el
-- camino privilegiado por el que antes se podía omitir la auditoría.
select set_config('qtpillo.t52_antes',
  (select count(*)::text from public.auditoria_log where accion like 'corpus_cnt%'), true);

set local session_replication_role = replica;
insert into public.infraccion_literales (codigo_infraccion, literal, descripcion, fuente_normativa)
values ('C.24', 'z', 'literal de prueba 52', 'fuente 52');
set local session_replication_role = origin;

select is(
  (select count(*)::int from public.auditoria_log where accion like 'corpus_cnt%'),
  current_setting('qtpillo.t52_antes')::int + 1,
  'la escritura en modo replica deja exactamente una auditoria nueva');
select ok(
  exists (select 1 from public.auditoria_log
           where accion = 'corpus_cnt.literal_insertado'
             and actor_tipo = 'sistema'
             and detalle -> 'clave' ->> 'codigo_infraccion' = 'C.24'
             and detalle -> 'clave' ->> 'literal' = 'z'),
  'la auditoria identifica el literal escrito en modo replica');

-- ── 3. El mismo camino no verifica ni omite la guardia ──────────────────────
select is(
  (select verificado::text || '/' || (verificado_por is null)::text
     from public.infraccion_literales where codigo_infraccion = 'C.24' and literal = 'z'),
  'false/true', 'una carga en modo replica nunca deja verificado=true');

select * from finish();
rollback;
