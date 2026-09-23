/**
 * Doble de `SupabaseService.cliente` para las pruebas de administración: registra cada consulta
 * (tabla o RPC, esquema, columnas, filtros, orden, rango, forma) y responde con lo que decida el
 * `responder`. Es «thenable»: se puede `await` en cualquier punto de la cadena, como en supabase-js.
 * Solo para specs: `*.fixtures.ts` queda fuera de la cobertura.
 */
export interface FiltroFalso {
  readonly operador: string;
  readonly columna: string;
  readonly valor: unknown;
}

export interface ConsultaFalsa {
  readonly esquema: string;
  readonly tabla: string | null;
  readonly rpc: string | null;
  readonly argumentos: unknown;
  operacion: 'select' | 'update' | 'insert' | 'upsert' | 'delete' | 'rpc';
  columnas: string | null;
  cambios: unknown;
  readonly filtros: FiltroFalso[];
  readonly ordenes: { readonly columna: string; readonly ascendente: boolean }[];
  rango: readonly [number, number] | null;
  forma: 'lista' | 'objeto' | 'objeto_opcional';
}

export interface RespuestaFalsa {
  readonly data: unknown;
  readonly error: unknown;
}

export type ResponderFalso = (consulta: ConsultaFalsa) => RespuestaFalsa;

export const filas = (data: unknown): RespuestaFalsa => ({ data, error: null });
export const fallo = (error: unknown): RespuestaFalsa => ({ data: null, error });

type Cadena = Record<string, (...argumentos: unknown[]) => unknown> & PromiseLike<RespuestaFalsa>;

export function clienteSupabaseFalso(responder: ResponderFalso) {
  const consultas: ConsultaFalsa[] = [];

  const construir = (consulta: ConsultaFalsa): Cadena => {
    const cadena = {} as Cadena;
    const filtro = (operador: string) => (columna: unknown, valor: unknown) => {
      consulta.filtros.push({ operador, columna: String(columna), valor });
      return cadena;
    };
    Object.assign(cadena, {
      select: (columnas: unknown = '*') => {
        consulta.columnas = String(columnas);
        return cadena;
      },
      update: (cambios: unknown) => {
        consulta.operacion = 'update';
        consulta.cambios = cambios;
        return cadena;
      },
      insert: (cambios: unknown) => {
        consulta.operacion = 'insert';
        consulta.cambios = cambios;
        return cadena;
      },
      upsert: (cambios: unknown) => {
        consulta.operacion = 'upsert';
        consulta.cambios = cambios;
        return cadena;
      },
      delete: () => {
        consulta.operacion = 'delete';
        return cadena;
      },
      /** `.or('a.like.x,b.like.y')`: un solo argumento; se anota como filtro `or` con la expresión en `columna`. */
      or: (expresion: unknown) => {
        consulta.filtros.push({ operador: 'or', columna: String(expresion), valor: null });
        return cadena;
      },
      eq: filtro('eq'),
      neq: filtro('neq'),
      is: filtro('is'),
      in: filtro('in'),
      ilike: filtro('ilike'),
      gte: filtro('gte'),
      gt: filtro('gt'),
      lte: filtro('lte'),
      lt: filtro('lt'),
      order: (columna: unknown, opciones?: unknown) => {
        const asc = (opciones as { ascending?: boolean } | undefined)?.ascending ?? true;
        consulta.ordenes.push({ columna: String(columna), ascendente: asc });
        return cadena;
      },
      range: (desde: unknown, hasta: unknown) => {
        consulta.rango = [Number(desde), Number(hasta)];
        return cadena;
      },
      limit: (n: unknown) => {
        consulta.rango = [0, Number(n) - 1];
        return cadena;
      },
      single: () => {
        consulta.forma = 'objeto';
        return cadena;
      },
      maybeSingle: () => {
        consulta.forma = 'objeto_opcional';
        return cadena;
      },
      then: (resolver?: (r: RespuestaFalsa) => unknown, rechazar?: (e: unknown) => unknown) => {
        consultas.push(consulta);
        return Promise.resolve()
          .then(() => responder(consulta))
          .then(resolver, rechazar);
      },
    });
    return cadena;
  };

  const nueva = (esquema: string, tabla: string | null, rpc: string | null, argumentos: unknown): ConsultaFalsa => ({
    esquema,
    tabla,
    rpc,
    argumentos,
    operacion: rpc ? 'rpc' : 'select',
    columnas: null,
    cambios: null,
    filtros: [],
    ordenes: [],
    rango: null,
    forma: 'lista',
  });

  const enEsquema = (esquema: string) => ({
    from: (tabla: string) => construir(nueva(esquema, tabla, null, null)),
    rpc: (nombre: string, argumentos?: unknown) => construir(nueva(esquema, null, nombre, argumentos ?? {})),
  });

  const cliente = { ...enEsquema('public'), schema: (esquema: string) => enEsquema(esquema) };
  return { cliente, consultas, supabase: { configurado: true, cliente } };
}

/** Respuesta por defecto: listas vacías, RPC sin dato. */
export const sinDatos: ResponderFalso = (c) => filas(c.operacion === 'rpc' ? null : c.forma === 'lista' ? [] : null);
