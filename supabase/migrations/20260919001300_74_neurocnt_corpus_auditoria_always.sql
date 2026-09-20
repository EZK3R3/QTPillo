-- =============================================================================
-- QTPillo · lote 74 · auditoría universal del corpus CNT: ENABLE ALWAYS
-- Corrige CA-neurocnt-corpus-mecanismo (ciclo de corrección 1, bloqueante 2).
-- El lote 73 creó trg_corpus_cnt_auditar con habilitación normal. Un trigger
-- normal no dispara bajo session_replication_role='replica', así que una carga
-- privilegiada podía producir un cambio efectivo admitido por la guardia sin
-- entrada en auditoria_log, contradiciendo la auditoría universal declarada.
-- Forward-only: el lote 73 ya está mergeado y no se reescribe; esto añade el
-- siguiente lote disponible.
-- Idempotente: enable always trigger lo es, y la aserción final falla si algún
-- trigger de auditoría del corpus no queda en ALWAYS.
-- =============================================================================
begin;

alter table public.infracciones         enable always trigger trg_corpus_cnt_auditar;
alter table public.infraccion_literales enable always trigger trg_corpus_cnt_auditar;

do $$
declare
  v_deriva text;
begin
  select string_agg(c.relname || '.' || t.tgname, ', ' order by c.relname)
    into v_deriva
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('infracciones', 'infraccion_literales')
     and t.tgname = 'trg_corpus_cnt_auditar'
     and t.tgenabled <> 'A';
  if v_deriva is not null then
    raise exception 'corpus_cnt_auditoria_no_always: %', v_deriva;
  end if;

  if (select count(*)
        from pg_catalog.pg_trigger t
        join pg_catalog.pg_class c on c.oid = t.tgrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('infracciones', 'infraccion_literales')
         and t.tgname = 'trg_corpus_cnt_auditar') <> 2 then
    raise exception 'corpus_cnt_auditoria_faltante: faltan triggers de auditoria del corpus CNT';
  end if;
end
$$;

commit;
