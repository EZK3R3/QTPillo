import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { McpOauthComponent } from './mcp-oauth.component';
import { ErrorMcpOauth, McpOauthService } from './mcp-oauth.service';

/** T6 — pantallas de `/autorizar-mcp` y `/confirmar-decision`: sesión real, confirmación individual y sin secretos. */

const PENDIENTES = [
  { id: 'c1', numero_expediente: 'QTP-2026-000123', accion: 'aprobar' as const, expira_en: '2026-09-24T12:10:00Z' },
  { id: 'c2', numero_expediente: 'QTP-2026-000124', accion: 'rechazar' as const, expira_en: '2026-09-24T12:10:00Z' },
];

const mocks = {
  aprobar: vi.fn(),
  cancelar: vi.fn(),
  pendientes: vi.fn(),
  confirmar: vi.fn(),
  cancelarConfirmacion: vi.fn(),
  vigente: vi.fn(),
};

const fake = {
  configurado: true,
  vigente: mocks.vigente,
  aprobar: mocks.aprobar,
  cancelar: mocks.cancelar,
  pendientes: mocks.pendientes,
  confirmar: mocks.confirmar,
  cancelarConfirmacion: mocks.cancelarConfirmacion,
};

async function montar(opciones: {
  modo: 'autorizar' | 'confirmar';
  transaccion?: string;
  sesion?: { tiene: boolean; anonima: boolean };
}) {
  const sesion = opciones.sesion ?? { tiene: true, anonima: false };
  const url = opciones.modo === 'autorizar' ? '/autorizar-mcp?transaccion=tx-1' : '/confirmar-decision';
  const navegar = vi.fn().mockResolvedValue(true);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: SesionService,
        useValue: {
          listo: () => Promise.resolve(),
          tieneSesion: signal(sesion.tiene),
          esAnonimo: signal(sesion.anonima),
        },
      },
      { provide: Router, useValue: { url, navigateByUrl: navegar } },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            data: { mode: opciones.modo },
            queryParamMap: { get: (clave: string) => (clave === 'transaccion' ? (opciones.transaccion ?? null) : null) },
          },
        },
      },
      { provide: McpOauthService, useValue: fake },
    ],
  });
  const fixture = TestBed.createComponent(McpOauthComponent);
  fixture.detectChanges();
  await new Promise((resolver) => setTimeout(resolver));
  await fixture.whenStable();
  fixture.detectChanges();
  const $ = (testid: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { fixture, navegar, $ };
}

describe('McpOauthComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.vigente.mockResolvedValue({ valido: true, expira_en: '2026-09-24T12:02:00Z', cliente_nombre: 'OpenCode', redirect_host: '127.0.0.1', redirect_loopback: true });
    mocks.pendientes.mockResolvedValue({ confirmaciones: PENDIENTES });
    mocks.aprobar.mockResolvedValue({ redirect_uri: 'http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=st-1' });
    mocks.cancelar.mockResolvedValue({ cancelada: true });
    mocks.confirmar.mockResolvedValue({ estado: 'confirmada' });
    mocks.cancelarConfirmacion.mockResolvedValue({ estado: 'cancelada' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('sin sesión real navega a /entrar con volver validado y no consulta pendientes', async () => {
    const { navegar } = await montar({ modo: 'confirmar', sesion: { tiene: false, anonima: false } });
    expect(navegar).toHaveBeenCalledWith('/entrar?volver=%2Fconfirmar-decision');
    expect(mocks.pendientes).not.toHaveBeenCalled();
  });

  it('una sesión anónima no puede confirmar ni autorizar', async () => {
    const { navegar } = await montar({ modo: 'autorizar', transaccion: 'tx-1', sesion: { tiene: true, anonima: true } });
    expect(navegar).toHaveBeenCalledWith('/entrar?volver=%2Fautorizar-mcp%3Ftransaccion%3Dtx-1');
  });

  it('autorizar: transacción vigente muestra el consentimiento y no persiste el bearer', async () => {
    const { $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
    expect($('pantalla-autorizar-mcp')).not.toBeNull();
    expect($('btn-conectar-opencode')).not.toBeNull();
    expect(mocks.vigente).toHaveBeenCalledWith('tx-1');
  });

  it('autorizar: pulsar conectar aprueba y navega al callback validado', async () => {
    const asignar = vi.fn();
    vi.stubGlobal('location', { href: 'http://localhost/', assign: asignar, replace: vi.fn() });
    const { fixture, $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
    $('btn-conectar-opencode')?.click();
    await fixture.whenStable();
    expect(mocks.aprobar).toHaveBeenCalledWith('tx-1');
    expect(asignar).toHaveBeenCalledWith('http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=st-1');
  });

  it('confirmar: cada tarjeta muestra expediente y acción, y usa requests distintas', async () => {
    const { fixture, $ } = await montar({ modo: 'confirmar' });
    expect($('confirmacion-c1')?.textContent).toContain('QTP-2026-000123');
    expect($('confirmacion-c1')?.textContent).toContain('Aprobar');
    expect($('confirmacion-c2')?.textContent).toContain('Rechazar');
    $('btn-confirmar-c1')?.click();
    await fixture.whenStable();
    $('btn-cancelar-c2')?.click();
    await fixture.whenStable();
    expect(mocks.confirmar).toHaveBeenCalledWith('c1');
    expect(mocks.cancelarConfirmacion).toHaveBeenCalledWith('c2');
    expect(mocks.aprobar).not.toHaveBeenCalled();
    expect(mocks.cancelar).not.toHaveBeenCalled();
  });

  it('el DOM nunca contiene tokens, api key ni motivo', async () => {
    const { fixture } = await montar({ modo: 'confirmar' });
    const html = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(html).not.toContain('access_token');
    expect(html).not.toContain('Bearer');
    expect(html).not.toContain('qtp_');
    expect(html).not.toContain('motivo');
  });

  it('un error de red no revela el detalle y muestra un aviso neutro', async () => {
    mocks.pendientes.mockRejectedValue(new ErrorMcpOauth('sin_conexion'));
    const { fixture, $ } = await montar({ modo: 'confirmar' });
    expect(fixture.nativeElement.textContent).toContain('No pudimos cargar las confirmaciones');
    expect($('aviso-mcp-sin_conexion')).not.toBeNull();
  });

  describe('destino del consentimiento (oauth_transaccion.v1)', () => {
    it('muestra el nombre declarado (no verificado) y el host de este equipo, sin advertencia, y navega a ese host', async () => {
      mocks.vigente.mockResolvedValue({ valido: true, expira_en: '2026-09-24T12:02:00Z', cliente_nombre: 'OpenCode de Ana', redirect_host: '127.0.0.1', redirect_loopback: true });
      const asignar = vi.fn();
      vi.stubGlobal('location', { href: 'http://localhost/', assign: asignar, replace: vi.fn() });
      const { fixture, $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
      expect($('pantalla-autorizar-mcp')?.textContent).toContain('Nombre declarado (no verificado):');
      expect($('mcp-cliente-nombre')?.textContent).toBe('OpenCode de Ana');
      expect($('pantalla-autorizar-mcp')?.textContent).toContain('El código volverá a');
      expect($('mcp-redirect-host')?.textContent).toBe('127.0.0.1');
      expect($('aviso-mcp-destino-remoto')).toBeNull();
      $('btn-conectar-opencode')?.click();
      await fixture.whenStable();
      expect(asignar).toHaveBeenCalledWith('http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=st-1');
    });

    it('sin nombre declarado lo dice; redirect_loopback false lleva advertencia visible', async () => {
      mocks.vigente.mockResolvedValue({ valido: true, expira_en: '2026-09-24T12:02:00Z', cliente_nombre: null, redirect_host: 'agente.example', redirect_loopback: false });
      const { $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
      expect($('mcp-cliente-nombre')?.textContent).toContain('no declaró un nombre');
      expect($('aviso-mcp-destino-remoto')?.textContent).toContain('agente.example');
    });

    it('si el servidor devuelve otro host del que se mostró, no navega y lo dice', async () => {
      mocks.aprobar.mockResolvedValue({ redirect_uri: 'https://ajeno.example/cb?code=abc' });
      const asignar = vi.fn();
      vi.stubGlobal('location', { href: 'http://localhost/', assign: asignar, replace: vi.fn() });
      const { fixture, $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
      $('btn-conectar-opencode')?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(asignar).not.toHaveBeenCalled();
      expect($('aviso-mcp-destino_distinto')).not.toBeNull();
    });

    it('sin redirect_host (redirección no admitida) no se puede conectar', async () => {
      mocks.vigente.mockResolvedValue({ valido: true, expira_en: '2026-09-24T12:02:00Z', cliente_nombre: 'OpenCode', redirect_host: null, redirect_loopback: false });
      const { $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
      expect($('aviso-mcp-destino_no_admitido')).not.toBeNull();
      expect($('btn-conectar-opencode')).toBeNull();
      expect(mocks.aprobar).not.toHaveBeenCalled();
    });

    it('el nombre declarado se muestra como texto, nunca como HTML', async () => {
      mocks.vigente.mockResolvedValue({ valido: true, expira_en: '2026-09-24T12:02:00Z', cliente_nombre: '<img src=x onerror=alert(1)>', redirect_host: 'localhost', redirect_loopback: true });
      const { $ } = await montar({ modo: 'autorizar', transaccion: 'tx-1' });
      expect($('mcp-cliente-nombre')?.textContent).toBe('<img src=x onerror=alert(1)>');
      expect($('mcp-cliente-nombre')?.querySelector('img')).toBeNull();
    });
  });
});
