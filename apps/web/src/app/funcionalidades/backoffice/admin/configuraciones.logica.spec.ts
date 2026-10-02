import {
  CLAVES_CONFIGURACION,
  CLAVES_DEL_PERFIL,
  ESQUEMA_POR_CLAVE,
  ETIQUETA_CLAVE,
  REGLAS_ADICIONALES_AYUDA,
  avisoPublicacion,
  cargarAyudaConfiguracion,
  compilarRestriccionesAyuda,
  diffJson,
  esClaveConfiguracion,
  formatearJson,
  formatearValorDiff,
  kBajoPiso,
  metasDuplicadas,
  parsearJson,
  validarConfiguracion,
  type SchemaAyuda,
} from './configuraciones.logica';

describe('claves y esquemas', () => {
  it('cubre las once claves del CHECK configuraciones_clave_dominio con un esquema y una etiqueta cada una', () => {
    // Copia del CHECK vigente (lote 145): una clave nueva en la base exige su esquema y su etiqueta aquí.
    const dominio = ['umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura', 'pipeline', 'limites_ingesta', 'mapa_calor', 'metas_reto', 'dataset_limites', 'integracion_demo', 'neurocnt_casos_referencia'];
    expect([...CLAVES_CONFIGURACION].sort()).toEqual([...dominio].sort());
    expect(new Set(Object.values(ESQUEMA_POR_CLAVE)).size).toBe(dominio.length);
    for (const clave of CLAVES_CONFIGURACION) expect(ETIQUETA_CLAVE[clave], clave).toBeTruthy();
    expect(ESQUEMA_POR_CLAVE.dataset_limites).toBe('dataset_limites.v1');
    expect(esClaveConfiguracion('dataset_limites')).toBe(true);
    expect(esClaveConfiguracion('metas_reto')).toBe(true);
    // RE-02: el interruptor de los casos de referencia rige al instante (no lo referencia un perfil).
    expect(ESQUEMA_POR_CLAVE.neurocnt_casos_referencia).toBe('neurocnt_casos_referencia.v1');
    expect(avisoPublicacion('neurocnt_casos_referencia')).toContain('rige al instante');
    expect(esClaveConfiguracion('otra')).toBe(false);
    expect(esClaveConfiguracion(null)).toBe(false);
  });

  it('avisa si rige al instante o al publicar un perfil', () => {
    for (const clave of CLAVES_DEL_PERFIL) expect(avisoPublicacion(clave)).toMatch(/perfil de ejecución/);
    expect(avisoPublicacion('mapa_calor')).toMatch(/al instante/);
    expect(avisoPublicacion('metas_reto')).toMatch(/al instante/);
    expect(avisoPublicacion('dataset_limites')).toMatch(/al instante/);
  });
});

describe('parsearJson', () => {
  it('acepta objetos y rechaza JSON roto, listas y valores sueltos', () => {
    expect(parsearJson('{"version":1,"k_minimo":5}')).toEqual({ ok: true, valor: { version: 1, k_minimo: 5 } });
    expect(parsearJson('{version:1}')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('[1,2]')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('null')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('7')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
  });
});

describe('metasDuplicadas', () => {
  const meta = (familia: string, metrica: string, tipo = 'total', valor = 'total') => ({ familia, metrica, dimension_tipo: tipo, dimension_valor: valor });

  it('detecta la combinación repetida y tolera valores que no son metas', () => {
    expect(metasDuplicadas({ metas: [meta('fraude', 'f1'), meta('fraude', 'f1')] })).toEqual(['fraude / f1 / total / total']);
    expect(metasDuplicadas({ metas: [meta('fraude', 'f1'), meta('fraude', 'f1', 'categoria', 'ia_generada')] })).toEqual([]);
    expect(metasDuplicadas({ metas: 'no' })).toEqual([]);
    expect(metasDuplicadas(null)).toEqual([]);
    expect(metasDuplicadas({ metas: [null, null] })).toEqual([' /  /  / ']);
  });
});

describe('diffJson', () => {
  it('es determinista, recorre objetos y listas y señala agregados, eliminados y cambios', () => {
    const anterior = { b: 1, a: { x: [1, 2, 3], y: 'igual' }, z: true };
    const nuevo = { a: { x: [1, 9], y: 'igual', w: null }, b: 2 };
    expect(diffJson(anterior, nuevo)).toEqual([
      { ruta: '/a/w', tipo: 'agregado', antes: undefined, despues: null },
      { ruta: '/a/x/1', tipo: 'cambiado', antes: 2, despues: 9 },
      { ruta: '/a/x/2', tipo: 'eliminado', antes: 3, despues: undefined },
      { ruta: '/b', tipo: 'cambiado', antes: 1, despues: 2 },
      { ruta: '/z', tipo: 'eliminado', antes: true, despues: undefined },
    ]);
    expect(diffJson(anterior, JSON.parse(JSON.stringify(anterior)))).toEqual([]);
  });

  it('un cambio de tipo en la raíz es un solo cambio y escapa los punteros', () => {
    expect(diffJson({ a: 1 }, [1])).toEqual([{ ruta: '/', tipo: 'cambiado', antes: { a: 1 }, despues: [1] }]);
    expect(diffJson({ 'a/b': 1 }, { 'a/b': 2 })[0]?.ruta).toBe('/a~1b');
    expect(diffJson([], [1])).toEqual([{ ruta: '/0', tipo: 'agregado', antes: undefined, despues: 1 }]);
  });
});

describe('formato y piso de k', () => {
  it('formatea el JSON con dos espacios y compacta los valores del diff', () => {
    expect(formatearJson({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatearValorDiff(undefined)).toBe('—');
    expect(formatearValorDiff({ a: 1 })).toBe('{"a":1}');
    expect(formatearValorDiff('x'.repeat(100))).toHaveLength(78);
  });

  it('detecta k_minimo por debajo del piso solo en mapa_calor', () => {
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 3 })).toBe(3);
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 5 })).toBeNull();
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 2.5 })).toBeNull();
    expect(kBajoPiso('metas_reto', { k_minimo: 1 })).toBeNull();
    expect(kBajoPiso('mapa_calor', null)).toBeNull();
  });
});

describe('validarConfiguracion', () => {
  it('valida contra el esquema de la clave y añade las metas duplicadas', async () => {
    expect(await validarConfiguracion('mapa_calor', { version: 1, k_minimo: 5 })).toEqual([]);
    const errores = await validarConfiguracion('mapa_calor', { version: 1, k_minimo: 0, extra: true });
    expect(errores.map((e) => e.ruta).sort()).toEqual(['/extra', '/k_minimo']);

    const meta = { familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 1, sentido: 'mayor_mejor', fuente: null };
    expect(await validarConfiguracion('metas_reto', { version: 1, metas: [meta] })).toEqual([]);
    const repetidas = await validarConfiguracion('metas_reto', { version: 1, metas: [meta, meta] });
    expect(repetidas).toEqual([{ ruta: '/metas', mensaje: 'Meta repetida: integridad / tasa_integridad / total / total' }]);

    // dataset_limites: de 1 MiB al techo físico del bucket (64 MiB).
    expect(await validarConfiguracion('dataset_limites', { version: 1, limite_bytes: 16_777_216 })).toEqual([]);
    const fueraDeRango = await validarConfiguracion('dataset_limites', { version: 1, limite_bytes: 67_108_865 });
    expect(fueraDeRango.map((e) => e.ruta)).toEqual(['/limite_bytes']);
  });
});

describe('compilarRestriccionesAyuda', () => {
  it('emite required, tipo, rango y objeto cerrado con rutas legibles', () => {
    const schema: SchemaAyuda = {
      type: 'object',
      additionalProperties: false,
      required: ['max_fotos'],
      properties: { max_fotos: { type: 'integer', minimum: 1, maximum: 3 } },
    };
    const filas = compilarRestriccionesAyuda('limites_captura', schema, new Map());
    expect(filas).toEqual(
      expect.arrayContaining([
        { campo: 'max_fotos', clave: 'limites_captura', regla: 'Obligatorio', significado: 'Debe estar presente.', condicion: null },
        { campo: 'max_fotos', clave: 'limites_captura', regla: 'Mínimo 1', significado: 'No puede ser menor que 1.', condicion: null },
        { campo: 'max_fotos', clave: 'limites_captura', regla: 'Máximo 3', significado: 'No puede ser mayor que 3.', condicion: null },
        {
          campo: '(raíz)',
          clave: 'limites_captura',
          regla: 'No admite propiedades adicionales',
          significado: 'Solo se permiten las propiedades declaradas.',
          condicion: null,
        },
      ]),
    );
  });

  it('propaga la condición de allOf.if/then y no la presenta como universal', () => {
    const schema: SchemaAyuda = {
      type: 'object',
      properties: { metrica: { enum: ['p50_ms', 'p95_ms'] } },
      allOf: [
        { if: { properties: { metrica: { not: { enum: ['p50_ms', 'p95_ms'] } } } }, then: { properties: { objetivo: { maximum: 1 } } } },
      ],
    };
    const filas = compilarRestriccionesAyuda('metas_reto', schema, new Map());
    const condicionadas = filas.filter((f) => f.campo === 'objetivo' && f.regla === 'Máximo 1');
    expect(condicionadas).toEqual([{ campo: 'objetivo', clave: 'metas_reto', regla: 'Máximo 1', significado: 'No puede ser mayor que 1.', condicion: 'Cuando metrica no es p50_ms ni p95_ms' }]);
  });

  it('renderiza el predicado const de allOf.if (pipeline por versión)', () => {
    const schema: SchemaAyuda = {
      type: 'object',
      properties: { version: { type: 'string' } },
      allOf: [{ if: { properties: { version: { const: 'v5' } } }, then: { required: ['embeddings'] } }],
    };
    const filas = compilarRestriccionesAyuda('pipeline', schema, new Map());
    expect(filas).toContainEqual({ campo: 'embeddings', clave: 'pipeline', regla: 'Obligatorio', significado: 'Debe estar presente.', condicion: 'Cuando version es v5' });
  });

  it('etiqueta las alternativas de oneOf y resuelve $defs locales y dependencias por $id', () => {
    const dependencia: SchemaAyuda = {
      $id: 'https://qtpillo.quipux.com/schemas/senal_condicion.v1.json',
      type: 'object',
      additionalProperties: false,
      $defs: { clausulas: { type: 'array', maxItems: 10, items: { type: 'object' } } },
      properties: { todas: { $ref: '#/$defs/clausulas' } },
    };
    const schema: SchemaAyuda = {
      type: 'object',
      $defs: { params: { oneOf: [{ type: 'object', required: ['v_bueno'] }, { type: 'object', maxProperties: 0 }] } },
      properties: { params: { $ref: '#/$defs/params' }, externo: { $ref: 'senal_condicion.v1.json' } },
    };
    const indice = new Map<string, SchemaAyuda>([
      ['senal_condicion.v1.json', dependencia],
      [dependencia['$id'] as string, dependencia],
    ]);
    const filas = compilarRestriccionesAyuda('umbrales_senales', schema, indice);

    expect(filas).toContainEqual({ campo: 'params', clave: 'umbrales_senales', regla: 'Una de 2 alternativas', significado: 'Debe cumplir una de las 2 alternativas.', condicion: null });
    expect(filas).toContainEqual({ campo: 'params.v_bueno', clave: 'umbrales_senales', regla: 'Obligatorio', significado: 'Debe estar presente.', condicion: 'Alternativa 1 de 2' });
    expect(filas).toContainEqual({ campo: 'params', clave: 'umbrales_senales', regla: 'Máximo 0 propiedades', significado: 'Debe declarar como máximo 0 propiedades.', condicion: 'Alternativa 2 de 2' });
    // El `$ref` externo aporta las restricciones del destino y sus `$defs` locales.
    expect(filas).toContainEqual({ campo: 'externo', clave: 'umbrales_senales', regla: 'No admite propiedades adicionales', significado: 'Solo se permiten las propiedades declaradas.', condicion: null });
    expect(filas).toContainEqual({ campo: 'externo.todas', clave: 'umbrales_senales', regla: 'Máximo 10 elementos', significado: 'Debe contener como máximo 10 elementos.', condicion: null });
  });

  it('una referencia no resoluble se muestra como referencia, sin inventar límites', () => {
    const schema: SchemaAyuda = { type: 'object', properties: { roto: { $ref: 'no_existe.v1.json' } } };
    const filas = compilarRestriccionesAyuda('umbrales_senales', schema, new Map());
    expect(filas).toContainEqual({
      campo: 'roto',
      clave: 'umbrales_senales',
      regla: 'Referencia no_existe.v1.json',
      significado: 'Restricciones definidas en no_existe.v1.json.',
      condicion: null,
    });
  });

  it('es determinista y ordena las filas por campo y regla', () => {
    const schema: SchemaAyuda = { type: 'object', properties: { b: { type: 'string' }, a: { type: 'integer' } } };
    const primera = compilarRestriccionesAyuda('mapa_calor', schema, new Map());
    expect(compilarRestriccionesAyuda('mapa_calor', schema, new Map())).toEqual(primera);
    const campos = primera.map((f) => f.campo);
    expect([...campos].sort()).toEqual(campos);
  });
});

describe('cargarAyudaConfiguracion', () => {
  it('devuelve una instantánea de la única clave pedida: identidad, descripción raíz y solo sus filas', async () => {
    const ayudas = await Promise.all(CLAVES_CONFIGURACION.map((clave) => cargarAyudaConfiguracion(clave)));

    ayudas.forEach((ayuda, indice) => {
      const clave = CLAVES_CONFIGURACION[indice]!;
      expect(ayuda.clave, clave).toBe(clave);
      expect(ayuda.etiqueta, clave).toBe(ETIQUETA_CLAVE[clave]);
      expect(ayuda.descripcion?.length ?? 0, `${clave} sin descripción raíz`).toBeGreaterThan(0);
      expect(ayuda.filas.length, `${clave} sin filas`).toBeGreaterThan(0);
      // Ninguna fila de otra clave: la instantánea queda congelada a la clave solicitada.
      expect(new Set(ayuda.filas.map((f) => f.clave)), clave).toEqual(new Set([clave]));
      for (const fila of ayuda.filas) expect(fila.clave, `${clave}/${fila.campo}`).toBe(clave);
    });
  });

  it('conserva las reglas condicionadas y externas de la clave y no mezcla claves ajenas', async () => {
    const limites = await cargarAyudaConfiguracion('limites_captura');
    const maxFotos = limites.filas.filter((f) => f.campo === 'max_fotos');
    expect(maxFotos).toEqual(
      expect.arrayContaining([expect.objectContaining({ regla: 'Mínimo 1' }), expect.objectContaining({ regla: 'Máximo 3' })]),
    );

    // Las dos sumas 1,00 de pesos_senales se concatenan tras las filas derivadas de su clave.
    const pesos = await cargarAyudaConfiguracion('pesos_senales');
    const adicionalesPesos = REGLAS_ADICIONALES_AYUDA.filter((f) => f.clave === 'pesos_senales');
    expect(pesos.filas.slice(-adicionalesPesos.length)).toEqual(adicionalesPesos);
    expect(pesos.filas.filter((f) => f.regla.includes('exactamente 1,00'))).toHaveLength(2);
    expect(pesos.filas.some((f) => f.clave === 'metas_reto')).toBe(false);

    const metas = await cargarAyudaConfiguracion('metas_reto');
    expect(metas.filas.some((f) => f.regla.includes('no se repite'))).toBe(true);
    const objetivoCondicionado = metas.filas.find((f) => f.campo === 'metas[].objetivo' && f.regla === 'Máximo 1');
    expect(objetivoCondicionado?.condicion).toBe('Cuando metrica no es p50_ms ni p95_ms');
    expect(metas.filas.some((f) => f.clave === 'limites_captura')).toBe(false);
  });

  it('mantiene rutas, reglas y significados válidos en la carga individual del dominio', async () => {
    for (const clave of CLAVES_CONFIGURACION) {
      const ayuda = await cargarAyudaConfiguracion(clave);
      const adicionales = new Set(REGLAS_ADICIONALES_AYUDA);
      for (const fila of ayuda.filas) {
        expect(fila.campo).toBeTruthy();
        expect(fila.regla).toBeTruthy();
        expect(fila.significado).toBeTruthy();
        expect(fila.condicion === null || fila.condicion.length > 0).toBe(true);
        if (!adicionales.has(fila)) expect(ESQUEMA_POR_CLAVE[fila.clave]).toBeTruthy();
      }
    }
  });
});
