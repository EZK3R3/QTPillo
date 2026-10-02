import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clienteSupabaseFalso, fallo, filas, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import type { NuevaReglaInput } from '../admin/reglas-alta.logica';
import { TAMANO_PAGINA_ROLES } from '../admin/roles.logica';
import { AdminService } from './admin.service';

/**
 * E5.1 y A-03 — los perfiles de ejecución se escriben SOLO por RPC: `crear_borrador_perfil` copia el
 * vigente y `publicar_perfil` retira el vigente y publica el borrador en una transacción de la base.
 * Las reglas de pico y placa y el rol de `perfiles` siguen editándose por UPDATE con `select`: un
 * UPDATE filtrado por la RLS (0 filas) no se da por aplicado. El corpus CNT ya no: se publica solo
 * por `publicar_corpus_cnt`. Ningún método toca `perfiles_ejecucion` ni `perfil_modelos` con
 * update/insert (DA-17).
 */
function montar(responder: ResponderFalso) {
  const { supabase, consultas } = clienteSupabaseFalso(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(AdminService), consultas };
}

const unaFila: ResponderFalso = (c) => filas(c.operacion === 'rpc' ? 'id-nuevo' : [{ id: c.filtros[0]?.valor }]);

/** Fila de inserción ya traducida por `reglas-alta.logica.ts`: snake_case, `verificado: false` y aplicable. */
const REGLA_NUEVA: NuevaReglaInput = {
  ciudad_id: '05001',
  tipo_vehiculo: 'carro',
  dia_semana: 1,
  posicion_digito: 'ultimo',
  digitos: [6, 9],
  hora_inicio: '05:00',
  hora_fin: '20:00',
  vigente_desde: '2026-08-03',
  vigente_hasta: null,
  fuente_normativa: 'Decreto 1234 de 2026',
  aplica_dias_no_habiles: false,
  exenciones: [],
  verificado: false,
  aplica: true,
};

describe('AdminService', () => {
  it('publicar es UNA llamada a antifraude.publicar_perfil y devuelve el id publicado', async () => {
    const { servicio, consultas } = montar(unaFila);
    await expect(servicio.publicarPerfil('perfil-borrador')).resolves.toBe('id-nuevo');
    expect(consultas).toHaveLength(1);
    expect(consultas[0]).toMatchObject({ esquema: 'antifraude', rpc: 'publicar_perfil', argumentos: { p_borrador_id: 'perfil-borrador' }, operacion: 'rpc' });
  });

  it('crear borrador llama a crear_borrador_perfil omitiendo lo que se copia del vigente', async () => {
    const { servicio, consultas } = montar(unaFila);
    const id = await servicio.crearBorradorPerfil({ clave: 'perfil-2026-10-v1', pipelineId: null, pesosId: 'pesos-2', umbralesId: null, bandasId: null, notas: 'Pesos nuevos' });
    expect(id).toBe('id-nuevo');
    expect(consultas[0]).toMatchObject({
      esquema: 'antifraude',
      rpc: 'crear_borrador_perfil',
      argumentos: { p_clave: 'perfil-2026-10-v1', p_configuracion_pesos_id: 'pesos-2', p_notas: 'Pesos nuevos' },
    });
    expect(Object.keys(consultas[0]?.argumentos as object)).not.toContain('p_regla_agregacion');
  });

  it('traduce los errores de la RPC de publicación (no borrador, sin modelos, sin permiso, inexistente)', async () => {
    const casos: [unknown, string][] = [
      [{ code: 'P0001', message: 'perfil_no_borrador: el perfil x esta en vigente; solo se publica un borrador' }, 'ADM-TRANSICION'],
      [{ code: 'P0001', message: 'perfil_sin_modelos: el perfil x es vigente sin modelo declarado para ocr_placa' }, 'ADM-DATOS'],
      [{ code: '42501', message: 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion' }, 'ADM-ROL'],
      [{ code: 'P0002', message: 'perfil_inexistente: x' }, 'ADM-SIN-FILA'],
    ];
    for (const [error, codigo] of casos) {
      TestBed.resetTestingModule();
      const { servicio } = montar(() => fallo(error));
      await expect(servicio.publicarPerfil('x')).rejects.toMatchObject({ codigo });
    }
  });

  it('una RPC que responde sin dato no se da por aplicada', async () => {
    const { servicio } = montar(() => filas(null));
    await expect(servicio.publicarPerfil('x')).rejects.toMatchObject({ codigo: 'ADM-DESC' });
  });

  it('un UPDATE que la RLS filtra (0 filas, sin error) no se da por aplicado: ADM-SIN-FILA', async () => {
    const { servicio } = montar(() => filas([]));
    await expect(servicio.cambiarRol('perfil-otro', 'validador')).rejects.toMatchObject({ codigo: 'ADM-SIN-FILA' });
  });

  it('rol y reglas escriben solo el campo editado de la fila indicada', async () => {
    const { servicio, consultas } = montar(unaFila);
    await servicio.cambiarRol('perfil-otro', 'validador');
    await servicio.actualizarRegla('regla-1', { verificado: true });
    await servicio.actualizarRegla('regla-2', { aplica: false });
    expect(consultas.map((c) => [c.esquema, c.tabla, c.operacion, c.cambios, c.filtros.map((f) => [f.columna, f.valor]), c.columnas])).toEqual([
      ['public', 'perfiles', 'update', { rol: 'validador' }, [['id', 'perfil-otro']], 'id'],
      ['public', 'reglas_pico_placa', 'update', { verificado: true }, [['id', 'regla-1']], 'id'],
      ['public', 'reglas_pico_placa', 'update', { aplica: false }, [['id', 'regla-2']], 'id'],
    ]);
  });

  it('cambiar la aplicabilidad no toca verificado ni las fechas: el parche es exacto', async () => {
    const { servicio, consultas } = montar(unaFila);
    await servicio.actualizarRegla('regla-1', { aplica: false });
    expect(consultas[0]?.cambios).toEqual({ aplica: false });
  });

  it('un UPDATE de aplicabilidad filtrado por la RLS (0 filas) no se da por aplicado: ADM-SIN-FILA', async () => {
    const { servicio } = montar(() => filas([]));
    await expect(servicio.actualizarRegla('regla-1', { aplica: false })).rejects.toMatchObject({ codigo: 'ADM-SIN-FILA' });
  });

  it('el corpus se publica con UNA sola RPC y nunca con UPDATE directo', async () => {
    const { servicio, consultas } = montar(unaFila);
    const cambios = [
      {
        op: 'actualizar' as const,
        objeto: 'infraccion' as const,
        codigo: 'C.02',
        esperado: { descripcion: 'Estacionar', fuente_normativa: 'Res. 3027', vigente: true, verificado: false, aplica: true },
        nuevo: { descripcion: 'Estacionar', fuente_normativa: 'Res. 3027', vigente: true, verificado: true, aplica: true },
      },
    ];
    await expect(servicio.publicarCorpus(cambios)).resolves.toBe('id-nuevo');
    expect(consultas).toHaveLength(1);
    expect(consultas[0]).toMatchObject({ esquema: 'public', rpc: 'publicar_corpus_cnt', argumentos: { p_cambios: cambios }, operacion: 'rpc' });
    // El cuerpo viaja con las claves exactas del contrato SQL, no con el modelo camelCase de la pantalla.
    const cuerpo = (consultas[0]?.argumentos as { p_cambios: { esperado: object; nuevo: object }[] }).p_cambios;
    expect(Object.keys(cuerpo[0]!.esperado).sort()).toEqual(['aplica', 'descripcion', 'fuente_normativa', 'verificado', 'vigente']);
    expect(Object.keys(cuerpo[0]!.nuevo).sort()).toEqual(['aplica', 'descripcion', 'fuente_normativa', 'verificado', 'vigente']);
  });

  it('ningún método escribe infracciones ni infraccion_literales directamente', async () => {
    const { servicio, consultas } = montar(unaFila);
    await servicio.infracciones();
    await servicio.literales();
    await servicio.publicarCorpus([]);
    const escriturasCorpus = consultas.filter(
      (c) => (c.tabla === 'infracciones' || c.tabla === 'infraccion_literales') && c.operacion !== 'select',
    );
    expect(escriturasCorpus).toEqual([]);
  });

  it('las lecturas piden solo las columnas que pinta la pantalla y mapean reglas y perfiles', async () => {
    const { servicio, consultas } = montar((c) => {
      if (c.tabla === 'reglas_pico_placa') {
        return filas([
          {
            id: 'r1',
            ciudad_id: 'MDE',
            tipo_vehiculo: 'particular',
            dia_semana: 1,
            posicion_digito: 'ultimo',
            digitos: [1, 2],
            hora_inicio: '05:00:00',
            hora_fin: '20:00:00',
            vigente_desde: '2026-01-01',
            vigente_hasta: null,
            verificado: true,
            aplica: false,
            ciudades: { nombre: 'Medellín' },
          },
        ]);
      }
      if (c.tabla === 'perfiles_ejecucion') {
        return filas([
          {
            id: 'p1',
            clave: 'perfil-2026-09-v1',
            estado: 'vigente',
            vigencia: '["2026-09-08 00:00:00+00",)',
            calibracion_id: null,
            aprobado_en: null,
            aprobacion_origen: 'migracion',
            notas: null,
            creado_en: '2026-09-08T00:00:00Z',
            configuracion_pipeline_id: 'c1',
            configuracion_pesos_id: 'c2',
            configuracion_umbrales_id: 'c3',
            configuracion_bandas_id: 'c4',
          },
        ]);
      }
      return filas([]);
    });
    expect(await servicio.infracciones()).toEqual([]);
    expect(await servicio.literales()).toEqual([]);
    expect(await servicio.perfilesUsuario()).toEqual([]);
    const [regla] = await servicio.reglas();
    expect(regla).toMatchObject({ id: 'r1', ciudadId: 'MDE', ciudad: 'Medellín', tipoVehiculo: 'particular', digitos: [1, 2], vigenteHasta: null, aplica: false });
    expect(consultas.find((c) => c.tabla === 'reglas_pico_placa')?.columnas).toContain('aplica');
    const [perfil] = await servicio.perfilesEjecucion();
    expect(perfil).toMatchObject({ id: 'p1', calibrado: false, pipelineId: 'c1', pesosId: 'c2', umbralesId: 'c3', bandasId: 'c4' });
    expect(consultas.every((c) => c.operacion === 'select')).toBe(true);
    expect(consultas.find((c) => c.tabla === 'perfiles_ejecucion')).toMatchObject({ esquema: 'antifraude', ordenes: [{ columna: 'creado_en', ascendente: false }] });
  });

  it('un fallo de lectura llega como ErrorAdmin traducido', async () => {
    const { servicio } = montar(() => fallo({ message: 'Failed to fetch' }));
    await expect(servicio.infracciones()).rejects.toMatchObject({ codigo: 'ADM-RED' });
  });

  it('pagina los perfiles de 10 en 10 con una fila extra y orden estable con desempate id', async () => {
    const { servicio, consultas } = montar(() =>
      filas(Array.from({ length: TAMANO_PAGINA_ROLES + 1 }, (_, i) => ({ id: `p${i}`, alias: `cuenta-${i}`, rol: 'ciudadano', activo: true }))),
    );
    const pagina = await servicio.paginaPerfiles();
    expect(consultas[0]).toMatchObject({
      tabla: 'perfiles',
      operacion: 'select',
      columnas: 'id, alias, rol, activo',
      ordenes: [
        { columna: 'rol', ascendente: true },
        { columna: 'creado_en', ascendente: true },
        { columna: 'id', ascendente: true },
      ],
      rango: [0, TAMANO_PAGINA_ROLES],
    });
    expect(pagina.filas).toHaveLength(TAMANO_PAGINA_ROLES);
    expect(pagina.hayMas).toBe(true);
  });

  it('la página 1 pide el rango siguiente y sin fila extra no hay más', async () => {
    const { servicio, consultas } = montar(() => filas([{ id: 'p10', alias: 'cuenta-10', rol: 'ciudadano', activo: true }]));
    const pagina = await servicio.paginaPerfiles(1);
    expect(consultas[0]?.rango).toEqual([TAMANO_PAGINA_ROLES, TAMANO_PAGINA_ROLES * 2]);
    expect(pagina.filas).toHaveLength(1);
    expect(pagina.hayMas).toBe(false);
  });

  it('una página negativa se protege desde cero y una última página sin filas no tiene siguiente', async () => {
    const { servicio, consultas } = montar(() => filas([]));
    const pagina = await servicio.paginaPerfiles(-3);
    expect(consultas[0]?.rango).toEqual([0, TAMANO_PAGINA_ROLES]);
    expect(pagina).toEqual({ filas: [], hayMas: false });
  });

  it('ciudades() pide código y nombre ordenados por nombre, sin filtrar por activa', async () => {
    const { servicio, consultas } = montar(() =>
      filas([
        { codigo_dane: '11001', nombre: 'Bogotá' },
        { codigo_dane: '05001', nombre: 'Medellín' },
      ]),
    );
    expect(await servicio.ciudades()).toEqual([
      { codigoDane: '11001', nombre: 'Bogotá' },
      { codigoDane: '05001', nombre: 'Medellín' },
    ]);
    expect(consultas).toHaveLength(1);
    expect(consultas[0]).toMatchObject({
      tabla: 'ciudades',
      operacion: 'select',
      columnas: 'codigo_dane, nombre',
      ordenes: [{ columna: 'nombre', ascendente: true }],
    });
    expect(consultas[0]?.filtros).toEqual([]);
  });

  it('crearRegla inserta la fila snake_case con verificado=false y aplica=true, y devuelve el id', async () => {
    const { servicio, consultas } = montar(() => filas([{ id: 'nuevo-uuid' }]));
    await expect(servicio.crearRegla(REGLA_NUEVA)).resolves.toBe('nuevo-uuid');
    expect(consultas).toHaveLength(1);
    expect(consultas[0]).toMatchObject({
      tabla: 'reglas_pico_placa',
      operacion: 'insert',
      columnas: 'id',
      filtros: [],
    });
    expect(consultas[0]?.cambios).toEqual({ ...REGLA_NUEVA, verificado: false, aplica: true });
    expect(consultas[0]?.cambios).toMatchObject({ vigente_hasta: null, tipo_vehiculo: 'carro', posicion_digito: 'ultimo' });
  });

  it('el alta fuerza aplica=true aunque el input lo traiga en false', async () => {
    const { servicio, consultas } = montar(() => filas([{ id: 'nuevo-uuid' }]));
    await servicio.crearRegla({ ...REGLA_NUEVA, aplica: false as unknown as true });
    expect(consultas[0]?.cambios).toMatchObject({ aplica: true });
  });

  it('un alta que la RLS filtra (0 filas, sin error) no se da por aplicada: ADM-SIN-FILA', async () => {
    const { servicio } = montar(() => filas([]));
    await expect(servicio.crearRegla(REGLA_NUEVA)).rejects.toMatchObject({ codigo: 'ADM-SIN-FILA' });
  });

  it('traduce los errores del alta con el formato real de la base (duplicado, contrato, rol, red)', async () => {
    const casos: [unknown, string][] = [
      [{ code: '23505', message: 'duplicate key value violates unique constraint "reglas_pp_uq"' }, 'ADM-NOMBRE'],
      [{ code: '23514', message: 'new row for relation "reglas_pico_placa" violates check constraint "reglas_pp_horas"' }, 'ADM-CONTRATO'],
      [{ code: '42501', message: 'new row violates row-level security policy for table "reglas_pico_placa"' }, 'ADM-ROL'],
      [{ message: 'Failed to fetch' }, 'ADM-RED'],
    ];
    for (const [error, codigo] of casos) {
      TestBed.resetTestingModule();
      const { servicio } = montar(() => fallo(error));
      await expect(servicio.crearRegla(REGLA_NUEVA)).rejects.toMatchObject({ codigo });
    }
  });
});
