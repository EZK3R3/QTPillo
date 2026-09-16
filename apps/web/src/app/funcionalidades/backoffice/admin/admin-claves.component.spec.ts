import { vi } from 'vitest';

import { AdminIntegracionService, type ClaveFirma } from '../servicios/admin-integracion.service';
import { AdminClavesComponent } from './admin-claves.component';
import { aBase64, huellaSha256 } from './claves-firma.logica';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const bytes = (n: number, semilla = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + semilla) % 256);
const PUBLICA = aBase64(bytes(32));
const SPKI = aBase64(Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00, ...bytes(32)]));
const PRIVADA_PEM = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----';

const CLAVES: ClaveFirma[] = [
  { id: 'k1', nombre: 'firma-2026', algoritmo: 'ed25519', huella: 'ab'.repeat(32), vigenteDesde: '2026-09-01T00:00:00Z', vigenteHasta: null, creadoEn: '2026-09-01T00:00:00Z' },
  { id: 'k0', nombre: 'firma-2025', algoritmo: 'ed25519', huella: 'cd'.repeat(32), vigenteDesde: '2025-09-01T00:00:00Z', vigenteHasta: '2026-09-01T00:00:00Z', creadoEn: '2025-09-01T00:00:00Z' },
];

function servicioFalso(claves = CLAVES) {
  return { claves: vi.fn(async () => claves), registrarClave: vi.fn(async () => 'k2') };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminClavesComponent, [proveedorDialogo(confirma), { provide: AdminIntegracionService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('AdminClavesComponent', () => {
  it('lista las claves con huella y vigencia; solo las vigentes se pueden reemplazar', async () => {
    const { porTestid } = await montar();
    const filas = porTestid('tabla-claves')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(2);
    expect(filas?.[0]?.classList.contains('vigente')).toBe(true);
    expect(filas?.[1]?.textContent).not.toContain('vigente');
    expect(porTestid<HTMLSelectElement>('select-reemplaza-clave')?.options).toHaveLength(2);
    expect(porTestid('aviso-solo-publica')).not.toBeNull();
  });

  it('una clave privada se rechaza al instante con ADM-CLAVE-PRIVADA y nunca viaja a la base', async () => {
    const { escribir, pulsar, porTestid, servicio } = await montar();
    await escribir('input-nombre-clave', 'firma-2027');
    await escribir('input-clave-publica', PRIVADA_PEM);
    expect(porTestid('errores-clave')?.textContent).toContain('ADM-CLAVE-PRIVADA');
    expect(porTestid('huella-clave')).toBeNull();
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).not.toHaveBeenCalled();

    await escribir('input-clave-publica', aBase64(bytes(16)));
    expect(porTestid('errores-clave')?.textContent).toContain('ADM-CLAVE-INVALIDA');
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).not.toHaveBeenCalled();
  });

  it('una pública válida muestra su huella y se registra por RPC con los 32 bytes crudos y la clave que reemplaza', async () => {
    const { escribir, pulsar, porTestid, refrescar, servicio } = await montar();
    await escribir('input-nombre-clave', 'firma-2027');
    await escribir('input-clave-publica', `-----BEGIN PUBLIC KEY-----\n${SPKI}\n-----END PUBLIC KEY-----`);
    const huella = await huellaSha256(bytes(32));
    await new Promise((resolver) => setTimeout(resolver, 10));
    await refrescar();
    expect(porTestid('errores-clave')).toBeNull();
    expect(porTestid('huella-clave')?.querySelector('[data-testid="hash-valor"]')?.getAttribute('title')).toBe(huella);
    await escribir('select-reemplaza-clave', 'k1', 'change');
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).toHaveBeenCalledWith('firma-2027', PUBLICA, 'k1');
    expect(porTestid('admin-aviso')?.textContent).toContain(`huella ${huella.slice(0, 12)}`);
    expect(porTestid<HTMLTextAreaElement>('input-clave-publica')?.value).toBe('');
    expect(servicio.claves).toHaveBeenCalledTimes(2);
  });

  it('el nombre corto solo se reprocha al intentar; cancelar no registra; el rechazo de la base se traduce', async () => {
    const { escribir, pulsar, porTestid, servicio } = await montar(false);
    await escribir('input-clave-publica', PUBLICA);
    expect(porTestid('errores-clave')).toBeNull();
    await pulsar('btn-registrar-clave');
    expect(porTestid('errores-clave')?.textContent).toMatch(/entre 3 y 80/);
    await escribir('input-nombre-clave', 'firma-2027');
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).not.toHaveBeenCalled();

    const roto = servicioFalso();
    roto.registrarClave.mockRejectedValue({ code: '22023', message: 'clave_ya_cerrada: la clave a reemplazar ya no esta vigente' });
    const conError = await montar(true, roto);
    await conError.escribir('input-nombre-clave', 'firma-2027');
    await conError.escribir('input-clave-publica', PUBLICA);
    await conError.pulsar('btn-registrar-clave');
    expect(conError.porTestid('admin-aviso')?.textContent).toContain('ADM-CLAVE-CERRADA');
  });

  it('sin claves muestra el estado vacío y conserva el formulario', async () => {
    const { porTestid } = await montar(true, servicioFalso([]));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('form-clave-firma')).not.toBeNull();
  });
});
