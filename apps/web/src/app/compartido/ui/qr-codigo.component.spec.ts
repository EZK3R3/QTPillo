import { TestBed } from '@angular/core/testing';
import { create } from 'qrcode';

import { QrCodigoComponent, trazarQr } from './qr-codigo.component';

describe('trazarQr', () => {
  const valor = 'https://qtpillo.quipux.com/verificar/QTP-2026-000342';

  it('un cuadrado por módulo oscuro, con zona de silencio', () => {
    const { modules } = create(valor, { errorCorrectionLevel: 'M' });
    let oscuros = 0;
    for (let f = 0; f < modules.size; f++) for (let c = 0; c < modules.size; c++) if (modules.get(f, c)) oscuros++;
    const trazo = trazarQr(valor);
    expect(trazo.lado).toBe(modules.size + 4);
    expect(trazo.d.match(/M/g)).toHaveLength(oscuros);
    expect(trazo.d).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
  });

  it('es determinista y cambia con el valor', () => {
    expect(trazarQr(valor).d).toBe(trazarQr(valor).d);
    expect(trazarQr(`${valor}9`).d).not.toBe(trazarQr(valor).d);
  });
});

describe('QrCodigoComponent', () => {
  it('pinta un SVG accesible sin imágenes ni HTML inyectado', async () => {
    const fixture = TestBed.createComponent(QrCodigoComponent);
    fixture.componentRef.setInput('valor', 'https://qtpillo.quipux.com/verificar/QTP-2026-000342');
    fixture.componentRef.setInput('etiqueta', 'Código QR para verificar el expediente');
    fixture.componentRef.setInput('tamano', 120);
    fixture.detectChanges();
    await fixture.whenStable();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Código QR para verificar el expediente');
    expect(svg?.getAttribute('width')).toBe('120');
    expect(svg?.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
    expect((fixture.nativeElement as HTMLElement).querySelector('img')).toBeNull();
  });
});
