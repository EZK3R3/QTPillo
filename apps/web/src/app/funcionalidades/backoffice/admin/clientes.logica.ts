import type { ErrorCampo } from '../admin.logica';

export interface ScopeIntegracion {
  readonly id: string;
  readonly etiqueta: string;
  readonly descripcion: string;
  /** Datos personales: nunca marcado por defecto y con advertencia visible. */
  readonly sensible: boolean;
}

/** Catálogo del CHECK `clientes_scopes` de `clientes_integracion`; un scope = una capacidad del MCP. */
export const SCOPES: readonly ScopeIntegracion[] = [
  { id: 'expedientes:leer', etiqueta: 'Leer expedientes', descripcion: 'Consultar y listar expedientes sin datos personales.', sensible: false },
  { id: 'expedientes:decidir', etiqueta: 'Registrar decisiones', descripcion: 'Aprobar o rechazar en nombre de un validador humano identificado.', sensible: false },
  { id: 'integridad:verificar', etiqueta: 'Verificar integridad', descripcion: 'Comprobar la cadena de custodia de un expediente.', sensible: false },
  { id: 'estadisticas:leer', etiqueta: 'Leer estadísticas', descripcion: 'Agregados y series sin datos personales.', sensible: false },
  {
    id: 'datos_personales:leer',
    etiqueta: 'Leer datos personales',
    descripcion: 'Acceso a datos personales del expediente (Ley 1581 de 2012). Solo con base legal documentada y por el tiempo necesario.',
    sensible: true,
  },
];

export const SCOPE_SENSIBLE = 'datos_personales:leer';

export const NOMBRE_CLIENTE_MIN = 3;
export const NOMBRE_CLIENTE_MAX = 80;

/** Lo que marca el formulario al abrirse: solo lectura de expedientes. */
export const scopesPorDefecto = (): string[] => ['expedientes:leer'];

export interface DatosCliente {
  readonly nombre: string;
  readonly scopes: readonly string[];
  /** Valor de `<input type="datetime-local">` (hora local del navegador) o vacío = sin expiración. */
  readonly expiraEn: string;
}

/** `datetime-local` → ISO con zona, o `null` si está vacío o no es una fecha. */
export function expiracionAIso(texto: string): string | null {
  const limpio = texto.trim();
  if (!limpio) return null;
  const fecha = new Date(limpio);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toISOString();
}

/** Validación local antes de `crear_cliente_integracion`; la base repite cada regla. */
export function validarCliente(datos: DatosCliente, ahora: Date = new Date()): ErrorCampo[] {
  const errores: ErrorCampo[] = [];
  const nombre = datos.nombre.trim();
  if (nombre.length < NOMBRE_CLIENTE_MIN || nombre.length > NOMBRE_CLIENTE_MAX) {
    errores.push({ campo: 'nombre', mensaje: `El nombre debe tener entre ${NOMBRE_CLIENTE_MIN} y ${NOMBRE_CLIENTE_MAX} caracteres.` });
  }
  const validos = new Set(SCOPES.map((s) => s.id));
  if (datos.scopes.length === 0) errores.push({ campo: 'scopes', mensaje: 'Marca al menos un alcance.' });
  else if (datos.scopes.some((s) => !validos.has(s))) errores.push({ campo: 'scopes', mensaje: 'Hay un alcance fuera del catálogo.' });
  if (datos.expiraEn.trim()) {
    const iso = expiracionAIso(datos.expiraEn);
    if (!iso) errores.push({ campo: 'expiraEn', mensaje: 'La fecha de expiración no es válida.' });
    else if (new Date(iso).getTime() <= ahora.getTime()) errores.push({ campo: 'expiraEn', mensaje: 'La expiración debe ser una fecha futura.' });
  }
  return errores;
}

export const testidScope = (scope: string): string => `chk-scope-${scope.replace(':', '-')}`;

export function etiquetaScope(scope: string): string {
  return SCOPES.find((s) => s.id === scope)?.etiqueta ?? scope;
}

/** Marca o desmarca un scope conservando el orden del catálogo. */
export function alternarScope(scopes: readonly string[], scope: string, activo: boolean): string[] {
  const conjunto = new Set(scopes);
  if (activo) conjunto.add(scope);
  else conjunto.delete(scope);
  return SCOPES.map((s) => s.id).filter((id) => conjunto.has(id));
}
